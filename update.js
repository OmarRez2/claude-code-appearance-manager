'use strict'
// Optional update checks against GitHub Releases. Nothing runs unless the user asks or opts in.
// Downloads are verified against the release's SHA256SUMS. A checksum from the same release detects damaged or
// substituted downloads in transit; it does not authenticate the publisher (release files are unsigned).
const https = require('node:https')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {spawn} = require('node:child_process')
const platform = require('./platform')

const REPO = 'OmarRez2/claude-code-appearance-manager'
const RELEASES = 'https://github.com/' + REPO + '/releases'
const HOSTS = new Set(['api.github.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'])
// Tests may point the checker at a loopback server; nothing else can be substituted.
const TEST_BASE = /^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(process.env.CAM_UPDATE_TEST_BASE || '') ? process.env.CAM_UPDATE_TEST_BASE : null
const LATEST = TEST_BASE ? TEST_BASE + 'latest' : `https://api.github.com/repos/${REPO}/releases/latest`
const UPDATES = path.join(platform.APP_HOME, 'updates')
const MAX_ASSET = 400 << 20

function allowed(url) {
  const u = new URL(url)
  if (TEST_BASE && url.startsWith(TEST_BASE)) return u
  if (u.protocol !== 'https:' || !HOSTS.has(u.hostname) || u.username || u.password) throw Error('Refusing update URL outside GitHub: ' + u.hostname)
  return u
}
function request(url, {maxBytes = 1 << 20, sink = null, redirects = 5, accept = 'application/json'} = {}) {
  return new Promise((resolve, reject) => {
    let u
    try { u = allowed(url) } catch (e) { return reject(e) }
    const lib = u.protocol === 'http:' ? http : https
    const req = lib.get(u, {headers:{'User-Agent':'claude-code-appearance-manager-update-check', Accept:accept}, timeout:20000}, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume()
        if (!redirects) return reject(Error('Too many redirects'))
        return resolve(request(new URL(res.headers.location, u).href, {maxBytes, sink, redirects:redirects - 1, accept}))
      }
      if (res.statusCode !== 200) { res.resume(); return reject(Error(res.statusCode === 404 ? 'No published release found.' : `GitHub answered ${res.statusCode}. Try again later.`)) }
      const declared = +res.headers['content-length']
      if (declared > maxBytes) { res.destroy(); return reject(Error('Response too large')) }
      let size = 0
      const chunks = []
      res.on('data', c => {
        size += c.length
        if (size > maxBytes) { res.destroy(Error('Response too large')); return }
        try {
          if (sink) sink(c, size); else chunks.push(c)
        } catch (e) { res.destroy(e); reject(e) }
      })
      res.on('end', () => resolve({size, body:sink ? null : Buffer.concat(chunks)}))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(Error('Connection timed out')))
    req.on('error', reject)
  })
}
const parseVersion = v => (/^v?(\d+)\.(\d+)\.(\d+)$/.exec(v) || []).slice(1).map(Number)
function newer(a, b) {
  const x = parseVersion(a), y = parseVersion(b)
  if (x.length !== 3 || y.length !== 3) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}
// The download that matches how this copy was installed.
function assetName(version, dist = platform.distribution(), arch = process.arch, plat = process.platform) {
  const stem = `claude-code-appearance-manager-${version}`
  switch (dist?.kind) {
    case 'windows-installer': return `${stem}-windows-${dist.arch}-setup.exe`
    case 'macos-app': return `${stem}-macos-${dist.arch}.dmg`
    case 'deb': return `${stem}-linux-${dist.arch === 'x64' ? 'amd64' : 'arm64'}.deb`
    case 'appimage': return `${stem}-linux-${dist.arch === 'x64' ? 'x86_64' : 'aarch64'}.AppImage`
    default: return plat === 'win32' ? `${stem}-windows.zip` : `${stem}-macos-linux.tar.gz`
  }
}
function parseSums(text) {
  const sums = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^([a-f0-9]{64}) [ *]([\w.+-]{1,200})$/.exec(line.trim())
    if (m) sums[m[2]] = m[1]
  }
  return sums
}
async function check() {
  const {body} = await request(LATEST, {accept:'application/vnd.github+json'})
  let rel
  try { rel = JSON.parse(body.toString('utf8')) } catch { throw Error('Unexpected response from GitHub.') }
  if (!rel || typeof rel.tag_name !== 'string' || !/^v\d+\.\d+\.\d+$/.test(rel.tag_name) || rel.draft || rel.prerelease) throw Error('The latest release has an unexpected format.')
  const latest = rel.tag_name.slice(1)
  const assets = Array.isArray(rel.assets) ? rel.assets.filter(a => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string' && Number.isFinite(a.size)) : []
  const name = assetName(latest)
  const asset = assets.find(a => a.name === name) || null
  const sumsAsset = assets.find(a => a.name === 'SHA256SUMS')
  let checksum = null
  if (asset && sumsAsset) {
    const sums = parseSums((await request(sumsAsset.browser_download_url, {maxBytes:1 << 16, accept:'application/octet-stream'})).body.toString('utf8'))
    checksum = sums[name] || null
  }
  try { platform.writePrefs({lastUpdateCheck:Date.now()}) } catch { /* optional */ }
  return {
    current:platform.VERSION, latest, newer:newer(latest, platform.VERSION),
    notes:typeof rel.body === 'string' ? rel.body.slice(0, 20000) : '',
    publishedAt:typeof rel.published_at === 'string' ? rel.published_at : null,
    page:RELEASES + '/tag/' + rel.tag_name,
    asset:asset && asset.size > 0 && asset.size <= MAX_ASSET ? {name:asset.name, size:asset.size, url:asset.browser_download_url} : null,
    checksum, distribution:platform.distribution()?.kind || 'portable',
  }
}
// Download and verify. progress receives {received,total}. Returns the verified file path.
async function download(info, progress = () => {}) {
  if (!info?.asset) throw Error('No download is available for this system. Use the releases page.')
  if (!/^[a-f0-9]{64}$/.test(info.checksum || '')) throw Error('The release has no checksum for this file, so it cannot be verified. Use the releases page.')
  if (!/^[\w.+-]{1,200}$/.test(info.asset.name)) throw Error('Unexpected file name')
  for (const dir of [platform.APP_HOME, UPDATES]) {
    if (fs.lstatSync(dir, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Refusing linked update folder')
  }
  fs.mkdirSync(UPDATES, {recursive:true, mode:0o700})
  const file = path.join(UPDATES, info.asset.name)
  const part = file + '.' + crypto.randomUUID() + '.part'
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(part, 'wx', 0o600)
  try {
    const {size} = await request(info.asset.url, {maxBytes:Math.min(info.asset.size, MAX_ASSET), accept:'application/octet-stream',
      sink:(chunk, received) => { if (fs.writeSync(fd, chunk) !== chunk.length) throw Error("Incomplete file write"); hash.update(chunk); progress({received, total:info.asset.size}) }})
    fs.closeSync(fd)
    if (size !== info.asset.size) throw Error('The download was incomplete. Try again.')
    if (hash.digest('hex') !== info.checksum) throw Error('The download does not match the published checksum and was discarded.')
    if (info.asset.name.endsWith('.AppImage')) fs.chmodSync(part, 0o755)
    fs.renameSync(part, file)
    return file
  } catch (e) {
    try { fs.closeSync(fd) } catch { /* closed */ }
    throw e
  } finally { fs.rmSync(part, {force:true}) }
}
// Hand the verified file to the operating system. Called only after the user confirms.
function open(file, checksum) {
  const name = path.basename(file)
  if (path.dirname(path.resolve(file)) !== path.resolve(UPDATES) || !fs.existsSync(file)) throw Error('Unknown update file')
  if (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile() || require('./runtime').sha256File(file) !== checksum)
    throw Error('The update file changed after download. Download it again.')
  const detached = (cmd, args) => { const c = spawn(cmd, args, {detached:true, stdio:'ignore', windowsHide:false}); c.on('error', () => {}); c.unref() }
  if (name.endsWith('-setup.exe') && platform.WIN) { detached(file, []); return {action:'installer', quit:true, message:'The installer is starting. The manager closes so files can be replaced.'} }
  if (name.endsWith('.dmg') && platform.MAC) { detached('open', [file]); return {action:'dmg', quit:false, message:'Drag the new app onto Applications and choose Replace, then reopen it.'} }
  if (name.endsWith('.deb')) { detached('xdg-open', [file]); return {action:'deb', quit:false, message:'Install it with your software installer, or run: sudo apt install ' + JSON.stringify(file)} }
  const dir = path.dirname(file)
  detached(platform.WIN ? 'explorer.exe' : platform.MAC ? 'open' : 'xdg-open', [dir])
  return {action:'reveal', quit:false, message:name.endsWith('.AppImage') ? 'Replace your current AppImage with the downloaded file and start it.' : 'Extract the archive and follow the upgrade steps in docs/INSTALL.md.'}
}
module.exports = {check, download, open, assetName, newer, parseSums, RELEASES, UPDATES}
