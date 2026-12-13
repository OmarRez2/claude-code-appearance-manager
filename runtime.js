'use strict'
// Bundled Node.js runtime management.
// Installed applications carry runtime/RUNTIME.json beside a pinned Node binary. Connecting copies that binary
// to a stable per-user folder (RUNTIME_HOME/node<major>-<platform>-<arch>) so the status line keeps working
// after the application is updated, moved, unmounted (AppImage) or removed, and without a system Node.js.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {RUNTIME_HOME, WIN} = require('./platform')

const MANIFEST = 'RUNTIME.json'
const binaryName = WIN ? 'node.exe' : path.join('bin', 'node')

function sha256File(file) {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(1 << 20)
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n))
  } finally { fs.closeSync(fd) }
  return hash.digest('hex')
}
function readManifest(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'))
    if (/^v\d+\.\d+\.\d+$/.test(m.node) && /^[a-z0-9]+$/.test(m.platform) && /^[a-z0-9]+$/.test(m.arch) &&
        /^[a-f0-9]{64}$/.test(m.sha256) && typeof m.binary === 'string' && !m.binary.includes('..')) return m
  } catch { /* absent or invalid */ }
  return null
}
// The runtime shipped inside an installed application, if any.
function bundled(appDir = __dirname) {
  const dir = path.join(appDir, 'runtime')
  const m = readManifest(dir)
  if (!m || m.platform !== process.platform || m.arch !== process.arch) return null
  const exe = path.join(dir, m.binary)
  return fs.existsSync(exe) ? {dir, exe, manifest:m} : null
}
const majorOf = m => m.node.slice(1).split('.')[0]
const targetDir = m => path.join(RUNTIME_HOME, `node${majorOf(m)}-${m.platform}-${m.arch}`)

function lstatNoLink(p) {
  const st = fs.lstatSync(p, {throwIfNoEntry:false})
  if (st?.isSymbolicLink()) throw Error('Refusing linked runtime path: ' + p)
  return st
}
// Windows can briefly lock a file that is being scanned or executed.
function retry(fn) {
  for (let attempt = 0; ; attempt++) {
    try { return fn() }
    catch (e) {
      if (!WIN || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || attempt >= 20) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)
    }
  }
}
// Copy, verify and swap the bundled runtime into its persistent folder. Returns the persistent executable.
function deploy(source = bundled()) {
  if (!source) throw Error('This copy of the application has no bundled runtime.')
  const {manifest:m} = source
  for (const p of [path.dirname(RUNTIME_HOME), RUNTIME_HOME]) lstatNoLink(p)
  fs.mkdirSync(RUNTIME_HOME, {recursive:true, mode:0o700})
  const target = targetDir(m)
  lstatNoLink(target)
  const current = readManifest(target)
  const exe = path.join(target, m.binary)
  if (current && current.sha256 === m.sha256 && fs.existsSync(exe) && sha256File(exe) === m.sha256) return exe
  const stage = path.join(RUNTIME_HOME, '.stage-' + crypto.randomUUID())
  try {
    fs.mkdirSync(path.join(stage, path.dirname(m.binary)), {recursive:true, mode:0o700})
    const staged = path.join(stage, m.binary)
    // Copy-on-write clone where the filesystem supports it (APFS, Btrfs, XFS); a plain copy elsewhere.
    fs.copyFileSync(source.exe, staged, fs.constants.COPYFILE_FICLONE)
    if (sha256File(staged) !== m.sha256) throw Error('Bundled runtime failed its integrity check. Reinstall the application.')
    if (!WIN) fs.chmodSync(staged, 0o755)
    for (const extra of ['LICENSE']) {
      const from = path.join(source.dir, extra)
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(stage, extra))
    }
    fs.writeFileSync(path.join(stage, MANIFEST), JSON.stringify(m, null, 2) + '\n', {mode:0o600})
    const probe = spawnSync(staged, ['-p', 'process.version'], {encoding:'utf8', timeout:20000, windowsHide:true})
    if (probe.status !== 0 || probe.stdout.trim() !== m.node) throw Error('Bundled runtime did not start: ' + (probe.error?.message || probe.stderr || probe.status))
    // A status line may be running from the current folder. Renaming a running binary's folder works on
    // Windows, macOS and Linux; deleting it does not on Windows, so the old copy is removed later.
    let old = null
    if (fs.existsSync(target)) { old = target + '.old-' + crypto.randomUUID(); retry(() => fs.renameSync(target, old)) }
    try { retry(() => fs.renameSync(stage, target)) }
    catch (e) { if (old) retry(() => fs.renameSync(old, target)); throw e }
    if (old) try { fs.rmSync(old, {recursive:true, force:true}) } catch { /* still running: collected later */ }
    return exe
  } finally { fs.rmSync(stage, {recursive:true, force:true}) }
}
// Describe a runtime executable referenced by a status line command.
function describe(exe, {deep = false} = {}) {
  const out = {path:exe, exists:false, kind:'system', version:null, verified:null}
  if (!exe) return out
  try { out.exists = fs.statSync(exe).isFile() } catch { out.exists = false }
  const inside = (root, p) => { const r = path.relative(root, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r) }
  const norm = p => WIN ? path.resolve(p).toLowerCase() : path.resolve(p)
  if (inside(norm(RUNTIME_HOME), norm(exe))) {
    out.kind = 'managed'
    const m = readManifest(path.dirname(WIN ? exe : path.dirname(exe)))
    if (m) { out.version = m.node; if (deep && out.exists) out.verified = sha256File(exe) === m.sha256 }
    else out.verified = false
  } else if (out.exists) {
    const b = bundled()
    if (b && norm(b.exe) === norm(exe)) { out.kind = 'application'; out.version = b.manifest.node }
    else if (norm(exe) === norm(process.execPath)) out.version = process.version
  }
  return out
}
// Remove interrupted stages, superseded copies and runtime folders nothing refers to.
function collect(referenced = new Set()) {
  lstatNoLink(path.dirname(RUNTIME_HOME))
  if (!lstatNoLink(RUNTIME_HOME)) return []
  const keep = new Set([...referenced].map(p => WIN ? path.resolve(p).toLowerCase() : path.resolve(p)))
  const b = bundled()
  const current = b ? targetDir(b.manifest) : null
  const removed = []
  for (const name of fs.readdirSync(RUNTIME_HOME)) {
    const dir = path.join(RUNTIME_HOME, name)
    const leftover = /^(?:\.stage-|node\d+-[a-z0-9]+-[a-z0-9]+\.old-)[0-9a-f-]{36}$/.test(name)
    const versioned = /^node\d+-[a-z0-9]+-[a-z0-9]+$/.test(name)
    if (!leftover && !versioned) continue
    if (dir === current || [...keep].some(k => k.startsWith((WIN ? dir.toLowerCase() : dir) + path.sep))) continue
    try { fs.rmSync(dir, {recursive:true, force:true}); removed.push(name) } catch { /* in use */ }
  }
  return removed
}
module.exports = {MANIFEST, binaryName, bundled, deploy, describe, collect, readManifest, sha256File, targetDir}
