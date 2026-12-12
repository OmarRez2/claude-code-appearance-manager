#!/usr/bin/env node
// Claude Code Appearance Manager — local server (Node standard library only).
// CLI: node server.js [--no-open] [--port N] | --apply-preset <id> | --print-preview <cols>
'use strict'
const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { spawn, execFile } = require('child_process')
const { THEME_TOKENS, TOKEN_NAMES, THEME_BASES, ANSI, buildPresets } = require('./presets')

const {HOME,WIN,DATA,CACHE_DIR,SETTINGS,CONFIG_FILE,THEME_FILE,THEME_SLUG,FRAGMENT_FILE,outputs,
  guard,read,writeAtomic,backup,locked,applyFiles,settingsChange,claude,wt,json} = require('./storage')
const terminalAvailable = !!(wt && claude && FRAGMENT_FILE && !(claude.endsWith('.cmd') && /[%!&|^<>]/.test(claude)))
const APP_DIR = __dirname
const PUBLIC = path.join(APP_DIR, 'public')
const THEMES_DIR = path.join(DATA, 'themes')
const HISTORY_DIR = path.join(DATA, 'history')
const LOCK_FILE = path.join(DATA, '.server.json')
const FONT_CACHE = path.join(DATA, 'fonts-cache.json')
const STATUSLINE = path.join(__dirname,'statusline.js')
const LAST_INPUT = path.join(CACHE_DIR,'last-input.json')
const PROFILE_GUID = '{b4526771-de5a-4ee0-9a11-0c0dec1a0de1}'
const SCHEME_NAME = 'Claude Appearance v1'
const HISTORY_KEEP = 40

const args = process.argv.slice(2)
process.umask(0o077)
const argVal = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }

// ───────────────────────────── helpers ─────────────────────────────
const readJson = (f) => { try { return JSON.parse(read(f)) } catch { return null } }
const HEX = /^#[0-9a-fA-F]{6}$/
const clone = (o) => JSON.parse(JSON.stringify(o))
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'theme'

const statusline = () => require('./statusline')
const builtins = buildPresets(statusline().DEFAULT_CONFIG)
const PRESETS = () => builtins
const preset = (id) => PRESETS().find((p) => p.id === id)

// ───────────────────────────── validation ─────────────────────────────
const WEIGHTS = ['thin', 'extra-light', 'light', 'semi-light', 'normal', 'medium', 'semi-bold', 'bold', 'extra-bold', 'black', 'extra-black']
const CURSORS = ['bar', 'vintage', 'underscore', 'doubleUnderscore', 'filledBox', 'emptyBox']
const INTENSE = ['all', 'bold', 'bright', 'none']
const numIn = (v, lo, hi, d, step) => { const n = typeof v === 'number' ? v : parseFloat(v); if (!Number.isFinite(n) || n < lo || n > hi) return d; return step ? Math.round(n / step) * step : n }
const safeText = (v, max, d, re = /^[^\x00-\x1f"<>|*?]+$/) => (typeof v === 'string' && v.trim() && v.length <= max && re.test(v) ? v.trim() : d)

function validateConfig(raw) {
  if (!isObj(raw) || !isObj(raw.statusline) || raw.version != null && raw.version !== 1) throw Object.assign(Error('Expected an appearance v1 object'),{status:400})
  const codex = preset('codex').config
  const src = raw
  const name = safeText(src.name, 60, 'Untitled')
  const sl = statusline().normalizeConfig({ statusline: src.statusline }).statusline
  const t = isObj(src.theme) ? src.theme : {}
  const theme = { base: THEME_BASES.includes(t.base) ? t.base : 'dark', overrides: {} }
  if (isObj(t.overrides)) for (const [k, v] of Object.entries(t.overrides)) if (TOKEN_NAMES.has(k) && typeof v === 'string' && HEX.test(v)) theme.overrides[k] = v.toLowerCase()
  const T = isObj(src.terminal) ? src.terminal : {}
  const D = codex.terminal
  const S = isObj(T.scheme) ? T.scheme : {}
  const scheme = {}
  for (const k of ['background', 'foreground', 'cursorColor', 'selectionBackground', ...ANSI]) scheme[k] = typeof S[k] === 'string' && HEX.test(S[k]) ? S[k].toLowerCase() : D.scheme[k]
  const terminal = {
    enabled: typeof T.enabled === 'boolean' ? T.enabled : D.enabled,
    profileName: safeText(T.profileName, 40, D.profileName, /^[\w .()+'-]+$/),
    startingDirectory: safeText(T.startingDirectory, 260, D.startingDirectory, /^[^\x00-\x1f"<>|*?]+$/),
    fontFace: safeText(T.fontFace, 64, D.fontFace, /^[\p{L}\p{N}\p{M} .,'()+&-]+$/u),
    fontSize: numIn(T.fontSize, 6, 48, D.fontSize, 0.5),
    fontWeight: WEIGHTS.includes(T.fontWeight) ? T.fontWeight : D.fontWeight,
    cellHeight: numIn(T.cellHeight, 0.8, 2.5, D.cellHeight, 0.05),
    cellWidth: numIn(T.cellWidth, 0.4, 1.2, D.cellWidth, 0.01),
    padding: Math.round(numIn(T.padding, 0, 40, D.padding)),
    cursorShape: CURSORS.includes(T.cursorShape) ? T.cursorShape : D.cursorShape,
    intenseTextStyle: INTENSE.includes(T.intenseTextStyle) ? T.intenseTextStyle : D.intenseTextStyle,
    opacity: Math.round(numIn(T.opacity, 20, 100, D.opacity)),
    scheme,
  }
  return { version: 1, name, statusline: sl, theme, terminal }
}

// ───────────────────────────── outputs ─────────────────────────────
function fragmentFor(t) {
  const r2 = (n) => String(Math.round(n * 100) / 100)
  return {
    $help: 'Written by Claude Code Appearance Manager. Edit it from the app, not by hand.',
    profiles: [{
      guid: PROFILE_GUID,
      name: t.profileName,
      commandline: claude.endsWith('.cmd') ? 'cmd.exe /d /s /k ""' + claude + '""' : '"' + claude + '"',
      startingDirectory: t.startingDirectory,
      icon: path.join(APP_DIR, 'icon.ico'),
      tabTitle: t.profileName,
      colorScheme: SCHEME_NAME,
      font: { face: t.fontFace, size: t.fontSize, weight: t.fontWeight, cellHeight: r2(t.cellHeight), cellWidth: r2(t.cellWidth) },
      padding: String(t.padding),
      cursorShape: t.cursorShape,
      intenseTextStyle: t.intenseTextStyle,
      opacity: t.opacity,
      hidden: false,
    }],
    schemes: [{ name: SCHEME_NAME, ...t.scheme }],
  }
}
const historyName = /^\d{13}-[a-f0-9-]{36}\.json$/
function historyList() {
  if (!fs.existsSync(guard(HISTORY_DIR))) return []
  return fs.readdirSync(HISTORY_DIR).filter(f=>historyName.test(f)).sort().reverse().map(f=>{
    const m = readJson(path.join(HISTORY_DIR,f))
    return m && {id:f,at:m.at,reason:m.reason,name:m.name}
  }).filter(Boolean)
}
function applyConfig(raw, reason) {
  const cfg = validateConfig(raw)
  const values = {config:json(cfg),theme:json({name:cfg.name,...cfg.theme})}
  const notes = []
  if (terminalAvailable) {
    if (cfg.terminal.enabled || read(FRAGMENT_FILE)?.includes(PROFILE_GUID))
      values.fragment = cfg.terminal.enabled ? json(fragmentFor(cfg.terminal)) : null
    notes.push('Restart Windows Terminal to refresh profiles.')
  } else notes.push('Terminal settings are preview and export only on this system.')
  const files = Object.fromEntries(Object.keys(values).map(k=>[k,read(outputs[k])]))
  const at = Date.now()
  const id = at+'-'+crypto.randomUUID()+'.json'
  const file = path.join(HISTORY_DIR,id)
  writeAtomic(file,json({at,reason,name:activeConfig()?.name,files}))
  try { applyFiles(values) } catch (e) { fs.unlinkSync(file); throw e }
  for (const old of historyList().slice(HISTORY_KEEP)) fs.unlinkSync(path.join(HISTORY_DIR,old.id))
  if (themeSetting() !== THEME_SLUG) notes.push('Choose Activate theme or select it with /theme.')
  return {ok:true,config:cfg,snapshot:id,notes}
}
function undoLast() {
  const [item] = historyList()
  if (!item) return {ok:false,error:'Nothing to undo.'}
  const file = path.join(HISTORY_DIR,item.id)
  const {files} = readJson(file)
  if (!isObj(files) || !Object.hasOwn(files,'config') || !Object.hasOwn(files,'theme') ||
    Object.entries(files).some(([k,v])=>!Object.hasOwn(outputs,k) || !(typeof v==='string'||v===null))) throw Error('Invalid snapshot')
  if (files.theme === null && themeSetting() === THEME_SLUG) require('./storage').releaseTheme()
  applyFiles(files)
  fs.unlinkSync(file)
  return {ok:true,restored:item,config:activeConfig()}
}
function activeConfig() {
  const c = readJson(CONFIG_FILE)
  return c?.version===1 && isObj(c.statusline) ? validateConfig(c) : null
}

function themeSetting() { const s = readJson(SETTINGS); return s && typeof s.theme === 'string' ? s.theme : null }
function activateTheme() {
  if (!read(THEME_FILE)) throw Error('Apply an appearance before activating it.')
  settingsChange({theme:THEME_SLUG})
  return {ok:true}
}

// ───────────────────────────── saved themes ─────────────────────────────
function listThemes() {
  fs.mkdirSync(guard(THEMES_DIR), { recursive: true, mode:0o700 })
  return fs.readdirSync(THEMES_DIR).filter((f) => /^[a-z0-9-]{1,48}\.json$/.test(f)).map((f) => {
    const c = readJson(path.join(THEMES_DIR, f))
    if (!isObj(c?.statusline) || c.version !== 1) return null
    return c ? { id: f.slice(0, -5), name: safeText(c.name,60,null) || f.slice(0, -5), config: validateConfig(c), mtime: fs.statSync(path.join(THEMES_DIR, f)).mtimeMs } : null
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
}
function saveTheme(cfgRaw, id) {
  const cfg = validateConfig(cfgRaw)
  if (id != null && (typeof id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(id) || !fs.existsSync(path.join(THEMES_DIR,id+'.json')))) throw Error('Unknown saved theme')
  const slug = typeof id === "string" && /^[a-z0-9-]{1,48}$/.test(id) ? id : uniqueSlug(slugify(cfg.name))
  backup(path.join(THEMES_DIR, slug+".json"))
  writeAtomic(path.join(THEMES_DIR, `${slug}.json`), JSON.stringify(cfg, null, 2) + '\n')
  return { ok: true, id: slug, config: cfg }
}
function uniqueSlug(base) {
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(base)) base += '-theme'
  let s = base, i = 2
  const taken = new Set(PRESETS().map((p) => p.id))
  while (taken.has(s) || fs.existsSync(path.join(THEMES_DIR, `${s}.json`))) s = `${base.slice(0,40)}-${i++}`
  return s
}
function deleteTheme(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(id)) return { ok: false, error: 'Bad theme id.' }
  const f = path.join(THEMES_DIR, `${id}.json`)
  if (!fs.existsSync(f)) return { ok: false, error: 'Theme not found.' }
  backup(f)
  fs.rmSync(f)
  return { ok: true }
}

// ───────────────────────────── preview samples ─────────────────────────────
function samples() {
  const latest = process.env.CAM_NO_PREVIEW === '1' ? null : readJson(LAST_INPUT)
  const live = latest && Date.now()-latest._at < 86400000 ? latest : null
  const now = Math.floor(Date.now() / 1000)
  const base = {
    session_id: 'preview', session_name: 'Preview session', version: '2.1.346',
    model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, effort: { level: 'high' }, thinking: { enabled: true },
    workspace: { current_dir: path.join(HOME, 'project'), project_dir: path.join(HOME, 'project') },
    cost: { total_cost_usd: 3.54, total_duration_ms: 47100000, total_api_duration_ms: 1200000 },
    context_window: { context_window_size: 1000000, used_percentage: 18, remaining_percentage: 82, current_usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: 174000 } },
    rate_limits: { five_hour: { used_percentage: 18, resets_at: now + 8100 }, seven_day: { used_percentage: 8, resets_at: now + 349200 } },
  }
  const busy = clone(base)
  busy.context_window = { ...busy.context_window, used_percentage: 92, remaining_percentage: 8 }
  if (busy.context_window.current_usage) {
    const size = busy.context_window.context_window_size || 1000000
    busy.context_window.current_usage = { input_tokens: 2, cache_creation_input_tokens: 2000, cache_read_input_tokens: Math.round(size * 0.92) - 2002 }
  }
  busy.rate_limits = { five_hour: { used_percentage: 81, resets_at: now + 2700 }, seven_day: { used_percentage: 63, resets_at: now + 200000 }, spend_limit: { used_percentage: 35, resets_at: now + 200000, used_usd: 17.5, limit_usd: 50, period: 'weekly' } }
  busy.prompt_cache = { caching_observed: true, warm: false, hit_ratio: 0.71 }
  busy.fast_mode = true
  busy.effort = { level: 'max' }
  const fresh = clone(base)
  delete fresh.session_name
  fresh.context_window = { context_window_size: (base.context_window || {}).context_window_size || 200000, used_percentage: null, remaining_percentage: null }
  fresh.cost = { total_cost_usd: 0, total_duration_ms: 9000 }
  fresh.thinking = { enabled: false }
  fresh.effort = { level: 'medium' }
  return {
    live: { label: live && live.model ? 'Live session (latest real data)' : 'Sample session (no live data yet)', d: live || base, mode: live?.permission_mode, cols: live && live._columns ? +live._columns : null },
    busy: { label: 'Busy session — high usage, warnings', d: busy, mode: 'bypassPermissions' },
    fresh: { label: 'New session — nothing used yet', d: fresh, mode: 'plan' },
  }
}
function preview(cfgRaw, cols, sample) {
  const cfg = validateConfig(cfgRaw)
  const all = samples()
  const s = Object.hasOwn(all,sample) ? all[sample] : all.live
  const opts = {preview:true,permissionMode:s.mode}
  const text = statusline().render(s.d, Math.max(30, Math.min(400, cols | 0 || 120)), { name: cfg.name, statusline: cfg.statusline }, opts)
  return { ok: true, ansi: text, label: s.label, liveCols: all.live.cols }
}

// ───────────────────────────── fonts ─────────────────────────────
let fontList = null
function loadFonts() {
  const cached = readJson(FONT_CACHE)
  if (cached && Date.now() - cached.t < 86400e3 && Array.isArray(cached.fonts)) { fontList = cached.fonts; return }
  const ps = 'Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }'
  const mac = process.platform === 'darwin'
  const [program,params] = WIN ? ['powershell.exe',['-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;'+ps]]
    : mac ? ['/usr/bin/osascript',['-l','JavaScript','-e',`ObjC.import("AppKit"); ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies).join("\\n")`]]
    : ['fc-list',['--format=%{family[0]}\\n']]
  execFile(program,params, { windowsHide: true, timeout: 20000, maxBuffer: 4 << 20 }, (err, out) => {
    if (err) { fontList = []; return }
    const names = [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))]
    const mono = /mono|code|consol|courier|cascadia|fira|jetbrains|hack|menlo|source code|iosevka|lucida console|nerd|terminal|fixed|sf mono|ubuntu mono|roboto mono|ibm plex mono|victor|operator|input/i
    fontList = [...names.filter((n) => mono.test(n)).sort().map((n) => ({ name: n, mono: true })), ...names.filter((n) => !mono.test(n)).sort().map((n) => ({ name: n, mono: false }))]
    try { writeAtomic(FONT_CACHE, JSON.stringify({ t: Date.now(), fonts: fontList })) } catch { /* optional */ }
  })
}

// ───────────────────────────── state ─────────────────────────────
function state() {
  const active = activeConfig()
  const examples = samples()
  return {
    active,
    editing: active || preset('codex').config,
    presets: PRESETS().map((p) => ({ id: p.id, name: p.name, description: p.description, config: validateConfig(p.config) })),
    themes: listThemes(),
    history: historyList().slice(0, 15),
    tokens: THEME_TOKENS,
    bases: THEME_BASES,
    components: statusline().COMPONENTS,
    meters: statusline().METERS,
    barStyles: Object.fromEntries(Object.entries(statusline().BAR_STYLES).map(([k, v]) => [k, v.name])),
    colorKeys: Object.keys(statusline().DEFAULT_CONFIG.statusline.colors),
    weights: WEIGHTS, cursors: CURSORS, intense: INTENSE, ansi: ANSI,
    fonts: fontList,
    themeSetting: themeSetting(), themeSlug: THEME_SLUG,
    terminalAvailable, detected:!!claude, connected:readJson(SETTINGS)?.statusLine?.command?.includes?.('appearance-manager-data/app/statusline.js') || false,
    fragmentExists: terminalAvailable && fs.existsSync(FRAGMENT_FILE),
    paths: { config: CONFIG_FILE, theme: THEME_FILE, fragment: FRAGMENT_FILE || "Preview only", statusline: STATUSLINE, themes: THEMES_DIR, history: HISTORY_DIR },
    samples: Object.fromEntries(Object.entries(examples).map(([k, v]) => [k, v.label])),
    liveCols: examples.live.cols,
  }
}

// ───────────────────────────── single-command modes (setup and tests) ─────────────────────────────
if (args.includes('--apply-preset')) {
  const p = preset(argVal('--apply-preset'))
  if (!p) { console.error('Unknown preset. Known:', PRESETS().map((x) => x.id).join(', ')); process.exit(2) }
  const r = locked(()=>applyConfig(p.config, `preset ${p.id}`))
  console.log(JSON.stringify({ ok: r.ok, snapshot: r.snapshot, notes: r.notes }, null, 2))
  process.exit(0)
}
if (args.includes('--print-preview')) {
  const cfg = activeConfig() || preset('codex').config
  process.stdout.write(preview(cfg, +argVal('--print-preview') || 120, argVal('--sample') || 'live').ansi + '\n')
  process.exit(0)
}

// ───────────────────────────── HTTP server ─────────────────────────────
const TOKEN = crypto.randomBytes(24).toString('hex')
let port = 0
let lastPing = 0
const started = Date.now()

function send(res, code, body, type) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
  })
  res.end(data)
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => { size += c.length; if (size > 1 << 20) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.resume() } else chunks.push(c) })
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })) } })
    req.on('error', reject)
  })
}
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/icon.png': ['icon.png', 'image/png'] }

async function handle(req, res) {
  const host = req.headers.host || ''
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 421, { error: 'Bad host' })
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  if (req.method === 'GET' && STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname]
    let body = fs.readFileSync(path.join(PUBLIC, file))

    return send(res, 200, body, type)
  }
  if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' })
  if (req.headers['sec-fetch-site']==='cross-site') return send(res,403,{error:'Cross-site request'})
  const given = Buffer.from(String(req.headers['x-cc-token'] || ''))
  const want = Buffer.from(TOKEN)
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(res, 403, { error: 'Forbidden' })
  const origin = req.headers.origin
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) return send(res, 403, { error: 'Bad origin' })
  lastPing = Date.now()
  const route = `${req.method} ${url.pathname}`
  try {
    switch (route) {
      case 'GET /api/state': return send(res, 200, state())
      case 'POST /api/ping': return send(res, 200, { ok: true, timestamp:process.env.CAM_NO_PREVIEW === '1' ? null : readJson(LAST_INPUT)?._at || null, fonts: fontList ? fontList.length : null })
      case 'GET /api/fonts': return send(res, 200, { fonts: fontList })
      case 'POST /api/preview': { const b = await readBody(req); return send(res, 200, preview(b.config, b.cols, b.sample)) }
      case 'POST /api/validate': { const b = await readBody(req); return send(res, 200, { ok: true, config: validateConfig(b.config) }) }
      case 'POST /api/apply': { const b = await readBody(req); return send(res, 200, { ...locked(()=>applyConfig(b.config, 'apply')), state: state() }) }
      case 'POST /api/undo': { const r = locked(()=>undoLast()); return send(res, 200, { ...r, state: state() }) }
      case 'POST /api/activate': { const r = locked(()=>activateTheme()); return send(res, 200, { ...r, state: state() }) }
      case 'POST /api/themes/save': { const b = await readBody(req); const r = locked(()=>saveTheme(b.config, b.id)); return send(res, 200, { ...r, state: state() }) }
      case 'POST /api/themes/delete': { const b = await readBody(req); const r = locked(()=>deleteTheme(b.id)); return send(res, 200, { ...r, state: state() }) }
      case 'POST /api/open-terminal': {
        if (!terminalAvailable || !fs.existsSync(FRAGMENT_FILE)) return send(res, 200, { ok: false, error: 'Apply with the Windows Terminal profile enabled first.' })
        const cfg = activeConfig()
        const p = spawn(wt, ['-w', 'new', 'new-tab', '-p', cfg ? cfg.terminal.profileName : 'Claude Code'], { detached: true, stdio: 'ignore', windowsHide: false })
        await new Promise((resolve,reject)=>{p.once('error',reject);p.once('spawn',resolve)})
        p.unref()
        return send(res, 200, { ok: true })
      }
      case 'POST /api/quit': send(res, 200, { ok: true }); return setTimeout(shutdown, 150)
      default: return send(res, 404, { error: 'Unknown endpoint' })
    }
  } catch (e) {
    return send(res, (e && e.status) || 500, { ok: false, error: e && e.message ? e.message : String(e) })
  }
}

function shutdown() {
  try { const l = readJson(LOCK_FILE); if (l && l.pid === process.pid) fs.rmSync(LOCK_FILE) } catch { /* ignore */ }
  process.exit(0)
}
function openWindow(port,token) {
  const url = 'http://127.0.0.1:'+port+'/#'+token
  if (args.includes('--no-open')) return console.log(url)
  const [cmd,params] = [process.platform==='darwin'?'open':'xdg-open',[url]]
  const child = spawn(cmd,params,{detached:true,stdio:'ignore',windowsHide:true})
  child.on('error',()=>console.error('Use node server.js --no-open and open the printed link.'))
  child.unref()
}

async function main() {
  if (WIN && !args.includes('--no-open')) {
    const exe = path.join(APP_DIR,'native','Claude Code Appearance Manager.exe')
    if (!fs.existsSync(exe) || !fs.existsSync(path.join(APP_DIR,'.managed'))) {
      console.error('Run node setup.js install and node setup.js start, or use --no-open.')
      process.exitCode = 1
      return
    }
    const host = spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:false})
    host.on('error',()=>console.error('Cannot open the native window. Use --no-open.'))
    host.unref()
    return
  }
  const native = WIN && args.includes('--native')
  fs.mkdirSync(guard(DATA), { recursive: true,mode:0o700 })
  // single instance: an existing healthy server just gets a new window
  const lock = readJson(LOCK_FILE)
  if (Number.isInteger(lock?.port) && lock.port>0 && lock.port<=65535 && /^[a-f0-9]{48}$/.test(lock.token)) {
    const alive = await new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port: lock.port, path: '/api/ping', method: 'POST', headers: { 'x-cc-token': lock.token, Host: `127.0.0.1:${lock.port}` }, timeout: 1500 }, (res) => resolve(res.statusCode === 200))
      r.on('error', () => resolve(false)); r.on('timeout', () => { r.destroy(); resolve(false) }); r.end()
    })
    if (alive) {
      if (native) process.stdin.resume()
      return openWindow(lock.port,lock.token)
    }
  }
  loadFonts()
  const server = http.createServer((req, res) => { handle(req, res).catch((e) => send(res, 500, { error: String(e) })) })
  server.listen(+argVal('--port') || 0, '127.0.0.1', () => {
    port = server.address().port
    writeAtomic(LOCK_FILE, JSON.stringify({ pid: process.pid, port, token: TOKEN, started }))
    openWindow(port,TOKEN)
  })
  // The native host owns the pipe. EOF also covers an unexpected host exit.
  if (native) {
    process.stdin.on('end',shutdown)
    process.stdin.resume()
    return
  }
  // close when the window has gone away (the page pings every 5 s)
  setInterval(() => {
    const idle = lastPing ? Date.now() - lastPing : Date.now() - started
    if ((lastPing && idle > 180000) || (!lastPing && idle > 120000)) shutdown()
  }, 5000).unref()
}
process.on('SIGTERM',shutdown)
process.on('SIGINT',shutdown)
main()
