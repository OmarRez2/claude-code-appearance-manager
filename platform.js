'use strict'
// Per-user application home, preferences and distribution identity.
// Loaded before storage.js so a saved Claude configuration folder can take effect for desktop launches,
// which do not inherit variables exported in shell profiles.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')

const WIN = process.platform === 'win32'
const MAC = process.platform === 'darwin'
const HOME = os.homedir()

function appHome() {
  const custom = process.env.CAM_APP_HOME
  if (custom) {
    if (!path.isAbsolute(custom)) throw Error('Use an absolute CAM_APP_HOME')
    return custom
  }
  if (WIN) return path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'ClaudeCodeAppearanceManager')
  if (MAC) return path.join(HOME, 'Library', 'Application Support', 'ClaudeCodeAppearanceManager')
  const xdg = process.env.XDG_DATA_HOME
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(HOME, '.local', 'share'), 'claude-code-appearance-manager')
}
const APP_HOME = appHome()
const PREFS_FILE = path.join(APP_HOME, 'prefs.json')
const RUNTIME_HOME = path.join(APP_HOME, 'runtime')

function noLinks(file) {
  for (let p = path.dirname(file); p !== path.dirname(p); p = path.dirname(p)) {
    if (fs.lstatSync(p, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Refusing linked path: ' + p)
    if (p === HOME || p === path.dirname(APP_HOME)) break
  }
  return file
}
function writeFileAtomic(file, text) {
  noLinks(file)
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700})
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, text, {mode:0o600, flag:'wx', flush:true})
    fs.renameSync(tmp, file)
  } finally { fs.rmSync(tmp, {force:true}) }
}

const PREF_KEYS = {
  onboarded: v => typeof v === 'boolean',
  updateCheck: v => typeof v === 'boolean',
  claudeConfigDir: v => v === null || (typeof v === 'string' && v.length < 1024 && path.isAbsolute(v)),
  knownConfigDirs: v => Array.isArray(v) && v.length <= 32 && v.every(x => typeof x === 'string' && path.isAbsolute(x)),
  lastUpdateCheck: v => v === null || Number.isFinite(v),
}
const DEFAULT_PREFS = {onboarded:false, updateCheck:false, claudeConfigDir:null, knownConfigDirs:[], lastUpdateCheck:null}
function readPrefs() {
  let raw = {}
  try {
    const stat = fs.statSync(noLinks(PREFS_FILE))
    if (stat.isFile() && stat.size < 65536) raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'))
  } catch { raw = {} }
  const prefs = {...DEFAULT_PREFS}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, ok] of Object.entries(PREF_KEYS)) if (Object.hasOwn(raw, k) && ok(raw[k])) prefs[k] = raw[k]
  }
  return prefs
}
function writePrefs(patch) {
  const next = {...readPrefs()}
  for (const [k, v] of Object.entries(patch || {})) {
    if (!Object.hasOwn(PREF_KEYS, k)) throw Error('Unknown preference: ' + k)
    if (!PREF_KEYS[k](v)) throw Error('Invalid preference: ' + k)
    next[k] = v
  }
  writeFileAtomic(PREFS_FILE, JSON.stringify(next, null, 2) + '\n')
  return next
}
function rememberConfigDir(dir) {
  const known = readPrefs().knownConfigDirs.filter(d => d !== dir)
  writePrefs({knownConfigDirs:[dir, ...known].slice(0, 32)})
}

// Where the Claude configuration folder came from. Applied once, before storage.js resolves paths.
let CONFIG_SOURCE = null
function applyConfigDir() {
  if (CONFIG_SOURCE) return CONFIG_SOURCE
  if (process.env.CLAUDE_CONFIG_DIR) CONFIG_SOURCE = 'environment'
  else {
    const chosen = readPrefs().claudeConfigDir
    if (chosen) { process.env.CLAUDE_CONFIG_DIR = chosen; CONFIG_SOURCE = 'preferences' }
    else CONFIG_SOURCE = 'default'
  }
  return CONFIG_SOURCE
}

// distribution.json marks an installed application (installer, app bundle, package or AppImage).
// Portable archives and the managed engine copy have none.
function distribution(dir = __dirname) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(dir, 'distribution.json'), 'utf8'))
    const kinds = ['windows-installer', 'macos-app', 'deb', 'appimage']
    if (d && kinds.includes(d.kind) && typeof d.version === 'string' && typeof d.arch === 'string') return {kind:d.kind, version:d.version, arch:d.arch, experimental:!!d.experimental}
  } catch { /* portable */ }
  return null
}
const VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version
const RESTART_CODE = 75

module.exports = {WIN, MAC, HOME, APP_HOME, PREFS_FILE, RUNTIME_HOME, VERSION, RESTART_CODE,
  readPrefs, writePrefs, rememberConfigDir, applyConfigDir, configSource:() => CONFIG_SOURCE || applyConfigDir(), distribution, writeFileAtomic}
