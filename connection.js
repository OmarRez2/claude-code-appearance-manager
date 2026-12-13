'use strict'
// Claude Code connection: command construction, command parsing and read-only diagnostics.
const fs = require('node:fs')
const path = require('node:path')
const {execFile} = require('node:child_process')
const storage = require('./storage')
const engine = require('./engine')
const runtime = require('./runtime')
const platform = require('./platform')

const {WIN, HOME} = platform

// ── command construction ──────────────────────────────────────────────────
// Claude Code runs status line and hook commands through a shell. On Windows that is Git Bash when present,
// otherwise PowerShell, and cmd.exe semantics matter for compatibility. A drive letter followed by a
// double-quoted remainder (C:"/Users/a b/node.exe") is parsed identically by all four, keeps spaces,
// apostrophes and non-Latin text intact and needs no call operator. Characters that any of them would
// interpret inside double quotes are refused.
const WINDOWS_UNSAFE = /["$`%\x00-\x1f\u201c\u201d\u201e]/
function windowsWord(file) {
  const p = path.win32.resolve(file).replaceAll('\\', '/')
  if (!/^[A-Za-z]:\//.test(p)) throw Object.assign(Error('Use a folder on a lettered drive. Network (UNC) paths are not supported for the status line: ' + file), {code:'unsupported-path'})
  const bad = p.match(WINDOWS_UNSAFE)
  if (bad) throw Object.assign(Error(`The path contains a character the Windows shells interpret (${JSON.stringify(bad[0])}). Move it or choose another Claude configuration folder: ${file}`), {code:'unsupported-path'})
  return p.slice(0, 2) + '"' + p.slice(2) + '"'
}
const posixWord = file => "'" + file.replaceAll("'", "'\\''") + "'"
function buildCommand(exe, script, win = WIN) {
  const word = win ? windowsWord : posixWord
  return word(exe) + ' ' + word(script)
}

// ── command parsing (diagnostics only; never executed) ────────────────────
// Returns the words a POSIX or PowerShell-style shell would pass, the quoting style, and whether shell
// operators make the command too complex to attribute.
function parseCommand(command) {
  if (typeof command !== 'string') return null
  let s = command.trim(), style = 'bare'
  if (/^&\s/.test(s)) { style = 'powershell-call'; s = s.replace(/^&\s+/, '') }
  else if (/^"/.test(s)) style = 'quoted-first'
  else if (/^'/.test(s)) style = 'single-quoted'
  else if (/^[A-Za-z]:"/.test(s)) style = 'drive-quoted'
  const words = []
  let cur = null, complex = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (/\s/.test(c)) { if (cur !== null) { words.push(cur); cur = null } continue }
    if (c === "'") { const end = s.indexOf("'", i + 1); if (end < 0) return {words, style, complex:true}; cur = (cur ?? '') + s.slice(i + 1, end); i = end; continue }
    if (c === '"') {
      let j = i + 1, part = ''
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === '\\' && /["\\$`]/.test(s[j + 1] || '')) part += s[++j]
        else { if (s[j] === '$' || s[j] === '`') complex = true; part += s[j] }
      }
      if (j >= s.length) return {words, style, complex:true}
      cur = (cur ?? '') + part; i = j; continue
    }
    if (/[|;<>&()$`]/.test(c)) complex = true
    if (c === '\\' && !WIN && i + 1 < s.length) { cur = (cur ?? '') + s[++i]; continue }
    cur = (cur ?? '') + c
  }
  if (cur !== null) words.push(cur)
  return {words, style, complex}
}
const normalize = p => { const r = path.resolve(WIN ? p.replace(/^\/([a-zA-Z])\//, '$1:/') : p); return WIN ? r.toLowerCase() : r }
const samePath = (a, b) => !!a && !!b && normalize(a) === normalize(b)
// Which program and script a command runs, when it is a plain two-word invocation.
function targets(command) {
  const parsed = parseCommand(command)
  if (!parsed || parsed.complex || parsed.words.length !== 2) return {parsed, exe:null, script:null}
  return {parsed, exe:parsed.words[0], script:parsed.words[1]}
}
function invokes(cmd, file) {
  const {exe, script} = targets(cmd)
  return !!exe && /^node(?:\.exe)?$/i.test(path.basename(exe)) && samePath(script, file)
}
const isRenderer = cmd => invokes(cmd, engine.RENDERER)
const isPermissionHook = cmd => invokes(cmd, engine.PERMISSION)
const shellCompatible = parsed => !WIN || !parsed || parsed.style === 'drive-quoted' || (parsed.style === 'bare' && !parsed.complex)

// ── sanitizing ────────────────────────────────────────────────────────────
function sanitizePath(p) {
  if (typeof p !== 'string') return p
  const home = HOME.replaceAll('\\', '/')
  let out = p.replaceAll('\\', '/')
  if (out.toLowerCase().startsWith(home.toLowerCase())) out = '~' + out.slice(home.length)
  return out
}
function maskSecrets(text) {
  return String(text)
    .replace(/((?:key|token|secret|password|passwd|auth)[\w-]*\s*[=:]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]')
}

// ── diagnostics ───────────────────────────────────────────────────────────
function claudeVersion(file, timeout = 8000) {
  return new Promise(resolve => {
    if (!file || /\.(cmd|bat)$/i.test(file)) return resolve(null)
    execFile(file, ['--version'], {timeout, windowsHide:true, maxBuffer:1 << 16}, (err, out) => {
      const m = !err && String(out).match(/\d+\.\d+\.\d+/)
      resolve(m ? m[0] : null)
    })
  })
}
function settingsState() {
  try {
    const src = storage.read(storage.SETTINGS)
    if (src === null) return {state:'missing', settings:{}, src}
    return {state:'ok', settings:storage.object(src), src}
  } catch (e) { return {state:'invalid', settings:null, error:e.code === 'ELOOP' || /linked/i.test(e.message) ? 'linked file refused' : 'not a valid JSON object'} }
}
function ledger() {
  try { return storage.object(storage.read(path.join(storage.DATA, 'restore.json'))) } catch { return {} }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Read-only status. Never writes, never prints settings content, tokens or session data.
async function status({version = false, deep = false, sanitize = false} = {}) {
  const issues = []
  const issue = (level, code, message) => issues.push({level, code, message})
  const P = p => sanitize ? sanitizePath(p) : p
  const dist = platform.distribution()
  const out = {
    schema:1,
    app:{version:platform.VERSION, distribution:dist ? dist.kind : 'portable', experimental:!!dist?.experimental, platform:process.platform, arch:process.arch, node:process.version},
    claude:{installed:!!storage.claude, path:storage.claude ? P(storage.claude) : null, version:null},
    config:{dir:P(storage.CLAUDE), source:platform.configSource(), exists:fs.existsSync(storage.CLAUDE), settings:'missing'},
    statusLine:{state:'none', style:null, shellCompatible:null, program:null},
    runtime:null, renderer:{path:P(engine.RENDERER), exists:fs.existsSync(engine.RENDERER)},
    engine:engine.state(), bundledRuntime:null,
    hooks:{permission:false},
    ledger:{managed:[], conflicts:[]},
    health:'not-connected', issues,
  }
  const b = runtime.bundled()
  out.bundledRuntime = b ? {version:b.manifest.node, path:P(b.exe)} : null
  if (version && storage.claude) out.claude.version = await claudeVersion(storage.claude)
  if (!storage.claude) issue('info', 'claude-missing', 'Claude Code was not found. Preview mode is available; install Claude Code to connect.')
  if (sanitize && out.engine.state === 'modified') out.engine.message = 'Engine integrity check failed. Preserve the folder for manual review.'
  if (out.engine.state === 'modified') issue('error', 'engine-modified', out.engine.message)

  const {state, settings, error} = settingsState()
  out.config.settings = state
  if (state === 'invalid') {
    out.health = 'settings-invalid'
    issue('error', 'settings-invalid', `settings.json is ${error}. Nothing will be changed until it is fixed.`)
    return out
  }
  const book = ledger()
  for (const key of ['statusLine', 'hooks', 'theme']) {
    const entry = book.fields?.[key]
    if (!entry) continue
    out.ledger.managed.push(key)
    if (!same(settings[key], entry.value)) out.ledger.conflicts.push(key)
  }
  const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {}
  out.hooks.permission = Object.values(hooks).some(groups => Array.isArray(groups) && groups.some(g => Array.isArray(g?.hooks) && g.hooks.some(h => isPermissionHook(h?.command))))

  const sl = settings.statusLine
  const tracked = out.ledger.managed.includes('statusLine')
  if (sl === undefined) {
    out.health = tracked ? 'conflict' : 'not-connected'
    if (tracked) issue('warning', 'external-change', 'The status line was removed outside the manager. Reconnect, or keep the current settings.')
    return out
  }
  if (!sl || typeof sl !== 'object' || typeof sl.command !== 'string') {
    out.statusLine.state = 'invalid'
    out.health = 'third-party'
    issue('warning', 'status-line-invalid', 'The current statusLine setting is not a command entry.')
    return out
  }
  const t = targets(sl.command)
  out.statusLine.style = t.parsed?.style || null
  out.statusLine.shellCompatible = shellCompatible(t.parsed)
  if (!isRenderer(sl.command)) {
    out.statusLine.state = 'third-party'
    // Only a plain program name is reported: never a leading VAR=value assignment or anything token-like.
    const name = t.exe ? path.basename(t.exe.replaceAll('\\', '/')) : ''
    out.statusLine.program = /^[\w.+-]{1,64}$/.test(name) && maskSecrets(name) === name ? name : 'custom command'
    out.health = tracked ? 'conflict' : 'third-party'
    issue(tracked ? 'warning' : 'info', tracked ? 'external-change' : 'third-party',
      tracked ? 'Another status line replaced the one this manager configured.' : 'Another status line is configured. Connecting replaces it after a backup; disconnecting later restores it.')
    return out
  }
  out.statusLine.state = 'managed'
  out.runtime = runtime.describe(t.exe && path.resolve(WIN ? t.exe.replace(/^\/([a-zA-Z])\//, '$1:/') : t.exe), {deep})
  if (sanitize) out.runtime.path = P(out.runtime.path)
  if (tracked && out.ledger.conflicts.includes('statusLine')) issue('warning', 'external-change', 'The status line command was edited outside the manager. Review the changes before reconnecting.')
  if (!tracked) issue('info', 'untracked', 'This connection was made outside the restore ledger; disconnect cannot restore an earlier status line.')
  if (!out.runtime.exists) issue('error', 'runtime-missing', 'The Node.js runtime used by the status line is missing, so Claude Code shows no status line. Use Repair.')
  else if (out.runtime.verified === false) issue('error', 'runtime-modified', 'The managed runtime failed its integrity check. Use Repair.')
  if (!out.renderer.exists) issue('error', 'renderer-missing', 'The status line renderer is missing. Use Repair.')
  if (!out.statusLine.shellCompatible) issue('warning', 'shell-compat', 'This command does not run in PowerShell, which Claude Code uses on Windows when Git Bash is absent. Use Repair to rewrite it.')
  if (out.runtime.kind === 'system' && b) issue('info', 'system-runtime', 'The status line uses a separately installed Node.js. Switch to the bundled runtime so it keeps working if that installation changes.')
  if (out.runtime.kind === 'application') issue('warning', 'app-runtime', 'The status line runs Node.js from inside the application folder, which updates replace. Use Repair.')
  if (b && out.engine.version && out.engine.version !== platform.VERSION) issue('info', 'engine-outdated', `The status line engine is version ${out.engine.version}; this application is ${platform.VERSION}. Repair updates it.`)
  out.health = issues.some(i => i.level === 'error') ? 'broken'
    : out.ledger.conflicts.length ? 'conflict'
    : issues.some(i => i.level === 'warning' || ['system-runtime', 'engine-outdated'].includes(i.code)) ? 'needs-attention' : 'connected'
  return out
}
module.exports = {buildCommand, windowsWord, posixWord, parseCommand, targets, isRenderer, isPermissionHook, shellCompatible,
  sanitizePath, maskSecrets, claudeVersion, status, settingsState}
