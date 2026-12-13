#!/usr/bin/env node
// Claude Code Appearance Manager — local server (Node standard library only).
// CLI: node server.js [--no-open] [--port N] | --apply-preset <id> | --print-preview <cols>
'use strict'
// A Claude configuration folder chosen in the app applies before any path is resolved.
const platform = require('./platform')
platform.applyConfigDir()
const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { spawn, execFile } = require('child_process')
const { THEME_TOKENS, TOKEN_NAMES, THEME_BASES, ANSI, buildPresets } = require('./presets')

const {HOME,WIN,DATA,CACHE_DIR,SETTINGS,CONFIG_FILE,THEME_FILE,THEME_SLUG,FRAGMENT_FILE,outputs,
  guard,read,writeAtomic,backup,locked,applyFiles,settingsChange,claude,wt,json,CLAUDE} = require('./storage')
const engine = require('./engine')
const connection = require('./connection')
const setup = require('./setup')
const update = require('./update')
const DIST = platform.distribution(__dirname)
const terminalAvailable = !!(wt && claude && FRAGMENT_FILE && !(claude.endsWith('.cmd') && /[%!&|^<>]/.test(claude)))
const APP_DIR = __dirname
const PUBLIC = path.join(APP_DIR, 'public')
const THEMES_DIR = path.join(DATA, 'themes')
const HISTORY_DIR = path.join(DATA, 'history')
const LOCK_FILE = path.join(DATA, '.server.json')
const FONT_CACHE = path.join(DATA, 'fonts-cache.json')
const STATUSLINE = engine.RENDERER
const BACKUPS_DIR = path.join(DATA,'backups')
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
      icon: fs.existsSync(path.join(engine.APP, 'icon.ico')) ? path.join(engine.APP, 'icon.ico') : path.join(APP_DIR, 'icon.ico'),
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
function snapshotFiles(item) {
  const {files} = readJson(path.join(HISTORY_DIR,item.id)) || {}
  if (!isObj(files) || !Object.hasOwn(files,'config') || !Object.hasOwn(files,'theme') ||
    Object.entries(files).some(([k,v])=>!Object.hasOwn(outputs,k) || !(typeof v==='string'||v===null))) throw Error('Invalid snapshot')
  return files
}
function putBack(files) {
  if (files.theme === null && themeSetting() === THEME_SLUG) require('./storage').releaseTheme()
  applyFiles(files)
}
function undoLast() {
  const [item] = historyList()
  if (!item) return {ok:false,error:'Nothing to undo.'}
  putBack(snapshotFiles(item))
  fs.unlinkSync(path.join(HISTORY_DIR,item.id))
  return {ok:true,restored:item,config:activeConfig()}
}
// Return to any earlier restore point. The current files are recorded first, so this can be undone too.
function restoreSnapshot(id) {
  const item = historyList().find(x => x.id === id)
  if (!item) throw Error('Unknown restore point')
  const files = snapshotFiles(item)
  const current = Object.fromEntries(Object.keys(files).map(k=>[k,read(outputs[k])]))
  const at = Date.now()
  const mark = path.join(HISTORY_DIR, at+'-'+crypto.randomUUID()+'.json')
  writeAtomic(mark, json({at,reason:'restore point',name:activeConfig()?.name,files:current}))
  try { putBack(files) } catch (e) { fs.unlinkSync(mark); throw e }
  for (const old of historyList().slice(HISTORY_KEEP)) fs.unlinkSync(path.join(HISTORY_DIR,old.id))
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
    terminalAvailable, detected:!!claude, connected:connection.isRenderer(readJson(SETTINGS)?.statusLine?.command),
    app: { version: platform.VERSION, distribution: DIST?.kind || 'portable', experimental: !!DIST?.experimental, platform: process.platform, arch: process.arch, restartable: args.includes('--restartable'), engineRunning: path.resolve(APP_DIR) === path.resolve(engine.APP) },
    prefs: (({onboarded, updateCheck, claudeConfigDir}) => ({onboarded, updateCheck, claudeConfigDir}))(platform.readPrefs()),
    config: { dir: CLAUDE, source: platform.configSource() },
    updateAvailable: updateState.info?.newer ? updateState.info.latest : null,
    fragmentExists: terminalAvailable && fs.existsSync(FRAGMENT_FILE),
    paths: { config: CONFIG_FILE, theme: THEME_FILE, fragment: FRAGMENT_FILE || "Preview only", statusline: STATUSLINE, themes: THEMES_DIR, history: HISTORY_DIR, backups: BACKUPS_DIR, settings: SETTINGS, appHome: platform.APP_HOME },
    samples: Object.fromEntries(Object.entries(examples).map(([k, v]) => [k, v.label])),
    liveCols: examples.live.cols,
  }
}


// ───────────────────────────── backups, diagnostics and updates ─────────────────────────────
const updateState = { info: null, progress: null, file: null, error: null, busy: false }
function listBackups() {
  if (!fs.existsSync(guard(BACKUPS_DIR))) return []
  return fs.readdirSync(BACKUPS_DIR, {withFileTypes:true}).map((d) => {
    const full = path.join(BACKUPS_DIR, d.name)
    const st = fs.lstatSync(full)
    if (st.isSymbolicLink()) return null
    if (d.isDirectory() && /^manual-[\dT-]+-[a-f0-9]{8}$/.test(d.name)) return { name: d.name, kind: 'manual', at: st.mtimeMs, files: fs.readdirSync(full).length }
    const m = /^[a-f0-9-]{36}-(.+)$/.exec(d.name)
    return d.isFile() && m ? { name: d.name, kind: 'automatic', of: m[1], at: st.mtimeMs, size: st.size } : null
  }).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, 200)
}
// A manual backup: Claude settings, the restore ledger and every managed output, copied as they are now.
function createBackup() {
  const name = 'manual-' + new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '') + '-' + crypto.randomBytes(4).toString('hex')
  const dir = path.join(BACKUPS_DIR, name)
  const sources = { 'settings.json': SETTINGS, 'restore.json': path.join(DATA, 'restore.json'), ...Object.fromEntries(Object.entries(outputs).map(([k, f]) => [k + '-' + path.basename(f), f])) }
  let copied = 0
  for (const [as, file] of Object.entries(sources)) {
    const value = read(file)
    if (value === null) continue
    writeAtomic(path.join(dir, as), value)
    copied++
  }
  if (!copied) throw Error('There is nothing to back up yet.')
  return { ok: true, name, copied }
}
function reveal(what) {
  const dirs = { backups: BACKUPS_DIR, data: DATA, appHome: platform.APP_HOME, updates: update.UPDATES }
  const dir = Object.hasOwn(dirs, what) && dirs[what]
  if (!dir) throw Error('Unknown folder')
  fs.mkdirSync(guard(dir), { recursive: true, mode: 0o700 })
  const [cmd, a] = WIN ? ['explorer.exe', [dir]] : process.platform === 'darwin' ? ['open', [dir]] : ['xdg-open', [dir]]
  const child = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: false })
  child.on('error', () => {})
  child.unref()
  return { ok: true }
}
// Fixed destinations only: the page can never ask the server to open an arbitrary address.
const LINKS = {
  'install-claude': 'https://docs.anthropic.com/en/docs/claude-code/setup',
  'statusline-docs': 'https://docs.anthropic.com/en/docs/claude-code/statusline',
  releases: update.RELEASES,
  issues: 'https://github.com/OmarRez2/claude-code-appearance-manager/issues',
  webview2: 'https://developer.microsoft.com/microsoft-edge/webview2/',
}
function openLink(which) {
  const url = Object.hasOwn(LINKS, which) && LINKS[which]
  if (!url) throw Error('Unknown link')
  const [cmd, a] = WIN ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  const child = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', () => {})
  child.unref()
  return { ok: true, url }
}
// A report safe to paste into an issue: no settings content, tokens, session data or home folder name.
async function diagnostics() {
  const s = await connection.status({ version: true, deep: true, sanitize: true })
  const prev = engine.state(engine.PREVIOUS)
  const lines = [
    '## Claude Code Appearance Manager diagnostics',
    `- App: ${s.app.version} (${s.app.distribution}${s.app.experimental ? ', experimental' : ''}) on ${s.app.platform}/${s.app.arch}, Node ${s.app.node}`,
    `- Bundled runtime: ${s.bundledRuntime ? s.bundledRuntime.version : 'none (portable copy uses the system Node.js)'}`,
    `- Claude Code: ${s.claude.installed ? 'found' + (s.claude.version ? ' ' + s.claude.version : '') : 'not found'}`,
    `- Configuration folder: ${s.config.dir} (${s.config.source}${s.config.exists ? '' : ', missing'}), settings: ${s.config.settings}`,
    `- Connection: ${s.health}; status line: ${s.statusLine.state}${s.statusLine.style ? ' (' + s.statusLine.style + ')' : ''}${s.statusLine.program ? ', program ' + s.statusLine.program : ''}`,
    `- Runtime: ${s.runtime ? `${s.runtime.kind}, ${s.runtime.exists ? 'present' : 'missing'}${s.runtime.version ? ', ' + s.runtime.version : ''}${s.runtime.verified === false ? ', integrity check failed' : ''}` : 'not in use'}`,
    `- Engine: ${s.engine.state}${s.engine.version ? ' ' + s.engine.version : ''}; previous build: ${prev.state}${prev.version ? ' ' + prev.version : ''}`,
    `- Permission hooks: ${s.hooks.permission ? 'enabled' : 'off'}; tracked fields: ${s.ledger.managed.join(', ') || 'none'}; conflicts: ${s.ledger.conflicts.join(', ') || 'none'}`,
    `- Windows Terminal profile: ${terminalAvailable ? 'available' : 'preview only'}`,
    ...(s.issues.length ? ['', '### Findings', ...s.issues.map((i) => `- [${i.level}] ${i.message}`)] : []),
  ]
  return { ok: true, text: lines.join('\n') + '\n', status: s }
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
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.css': ['app.css', 'text/css; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/manage.js': ['manage.js', 'text/javascript; charset=utf-8'], '/icon.png': ['icon.png', 'image/png'] }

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
    if (['POST /api/activate', 'POST /api/undo', 'POST /api/history/restore'].includes(route)) {
      const b = await readBody(req)
      if (b?.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
      const result = locked(() => route.endsWith('/activate') ? activateTheme()
        : route.endsWith('/undo') ? undoLast() : restoreSnapshot(String(b.id || '')))
      return send(res, 200, { ...result, state: state() })
    }
    switch (route) {
      case 'GET /api/state': return send(res, 200, state())
      case 'POST /api/ping': return send(res, 200, { ok: true, timestamp:process.env.CAM_NO_PREVIEW === '1' ? null : readJson(LAST_INPUT)?._at || null, fonts: fontList ? fontList.length : null })
      case 'GET /api/fonts': return send(res, 200, { fonts: fontList })
      case 'POST /api/preview': { const b = await readBody(req); return send(res, 200, preview(b.config, b.cols, b.sample)) }
      case 'POST /api/validate': { const b = await readBody(req); return send(res, 200, { ok: true, config: validateConfig(b.config) }) }
      case 'POST /api/apply': { const b = await readBody(req); return send(res, 200, { ...locked(()=>applyConfig(b.config, 'apply')), state: state() }) }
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
      case 'GET /api/connection': return send(res, 200, { ok: true, ...(await connection.status({ version: url.searchParams.get('version') === '1', deep: url.searchParams.get('deep') === '1' })) })
      case 'POST /api/connection/plan': { const b = await readBody(req); const {hooks, ...plan} = setup.planConnect({ permissions: b.permissions === true }); return send(res, 200, { ok: true, plan }) }
      case 'POST /api/connection/connect': {
        const b = await readBody(req)
        if (b.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
        const r = locked(() => setup.connect({ permissions: b.permissions === true, replace: b.replace === true, revision: b.revision }))
        return send(res, 200, { ...r, connection: await connection.status({ deep: true }), state: state() })
      }
      case 'POST /api/connection/repair': {
        const b = await readBody(req)
        if (b.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
        const r = locked(() => setup.repair(b.revision))
        return send(res, 200, { ...r, connection: await connection.status({ deep: true }), state: state() })
      }
      case 'POST /api/connection/disconnect': {
        const b = await readBody(req)
        if (b.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
        const r = locked(() => setup.disconnect({ forget: b.forget === true }))
        return send(res, 200, { ...r, connection: await connection.status({}), state: state() })
      }
      case 'POST /api/restore-all': {
        const b = await readBody(req)
        if (b.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
        locked(() => setup.restoreAll('restore'))
        return send(res, 200, { ok: true, connection: await connection.status({}), state: state() })
      }
      case 'POST /api/engine/rollback': {
        const b = await readBody(req)
        if (b.confirm !== true) return send(res, 400, { ok: false, error: 'Confirmation required' })
        if (path.resolve(APP_DIR) === path.resolve(engine.APP)) return send(res, 409, { ok: false, error: 'This window runs from the engine itself. Use node setup.js rollback with the manager closed.' })
        locked(() => setup.rollback())
        return send(res, 200, { ok: true, connection: await connection.status({}), state: state() })
      }
      case 'GET /api/diagnostics': return send(res, 200, await diagnostics())
      case 'POST /api/prefs': {
        const b = await readBody(req)
        const patch = {}
        for (const k of ['onboarded', 'updateCheck']) if (typeof b[k] === 'boolean') patch[k] = b[k]
        platform.writePrefs(patch)
        return send(res, 200, { ok: true, state: state() })
      }
      case 'POST /api/config-dir': {
        if (platform.configSource() === 'environment') throw Error('CLAUDE_CONFIG_DIR overrides the configuration folder.')
        const b = await readBody(req)
        const dir = b.dir === null ? null : typeof b.dir === 'string' ? b.dir.trim() : undefined
        if (dir !== null && (!dir || dir.length > 1000 || !path.isAbsolute(dir) || /[\x00-\x1f]/.test(dir))) return send(res, 400, { ok: false, error: 'Enter an absolute folder path.' })
        if (dir !== null && !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return send(res, 400, { ok: false, error: 'That folder does not exist.' })
        platform.writePrefs({ claudeConfigDir: dir })
        return send(res, 200, { ok: true, restartRequired: path.resolve(dir || path.join(HOME, '.claude')) !== path.resolve(CLAUDE), restartable: args.includes('--restartable') })
      }
      case 'POST /api/restart':
        if (!args.includes('--restartable')) return send(res, 200, { ok: false, error: 'Close the manager and open it again to use the new folder.' })
        send(res, 200, { ok: true })
        return setTimeout(() => shutdown(platform.RESTART_CODE), 150)
      case 'GET /api/backups': return send(res, 200, { ok: true, backups: listBackups(), history: historyList(), engine: engine.state(), previous: engine.state(engine.PREVIOUS) })
      case 'POST /api/backups/create': return send(res, 200, locked(() => createBackup()))
      case 'POST /api/open-link': { const b = await readBody(req); return send(res, 200, openLink(String(b.which || ''))) }
      case 'POST /api/reveal': { const b = await readBody(req); return send(res, 200, reveal(String(b.what || ''))) }
      case 'POST /api/update/check': updateState.error = null; updateState.info = await update.check(); return send(res, 200, { ok: true, ...updateState.info })
      case 'POST /api/update/download': {
        if (updateState.busy) return send(res, 409, { ok: false, error: 'A download is already running.' })
        if (!updateState.info?.newer) return send(res, 400, { ok: false, error: 'Check for updates first.' })
        Object.assign(updateState, { busy: true, error: null, file: null, progress: { received: 0, total: updateState.info.asset?.size || 0 } })
        const downloadInfo = updateState.info
        update.download(downloadInfo, (p) => { updateState.progress = p }).then((f) => { updateState.file = f; updateState.checksum = downloadInfo.checksum })
          .catch((e) => { updateState.error = e.message }).finally(() => { updateState.busy = false })
        return send(res, 200, { ok: true })
      }
      case 'GET /api/update/progress': return send(res, 200, { ok: true, busy: updateState.busy, progress: updateState.progress, file: updateState.file && path.basename(updateState.file), error: updateState.error })
      case 'POST /api/update/open': {
        const b = await readBody(req)
        if (b.confirm !== true || !updateState.file) return send(res, 400, { ok: false, error: 'Download and confirm first.' })
        const r = update.open(updateState.file, updateState.checksum)
        send(res, 200, { ok: true, ...r })
        if (r.quit) setTimeout(shutdown, 600)
        return
      }
      case 'POST /api/quit': send(res, 200, { ok: true }); return setTimeout(shutdown, 150)
      default: return send(res, 404, { error: 'Unknown endpoint' })
    }
  } catch (e) {
    return send(res, (e && e.status) || 500, { ok: false, error: e && e.message ? e.message : String(e) })
  }
}

function shutdown(code = 0) {
  try { const l = readJson(LOCK_FILE); if (l && l.pid === process.pid) fs.rmSync(LOCK_FILE) } catch { /* ignore */ }
  process.exit(typeof code === 'number' ? code : 0)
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
    if (!fs.existsSync(exe) || !(DIST || fs.existsSync(path.join(APP_DIR,'.managed')))) {
      console.error('Run node setup.js install and node setup.js start, or use --no-open.')
      process.exitCode = 1
      return
    }
    const host = spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:false})
    host.on('error',()=>console.error('Cannot open the native window. Use --no-open.'))
    host.unref()
    return
  }
  const native = args.includes('--native')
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
    // Opt-in daily update check. Off by default; never downloads anything.
    const prefs = platform.readPrefs()
    if (prefs.updateCheck && !(prefs.lastUpdateCheck > Date.now() - 86400000)) update.check().then((i) => { updateState.info = i }).catch(() => {})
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
