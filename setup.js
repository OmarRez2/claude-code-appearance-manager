'use strict'
// Command line and library for installing the managed engine and connecting Claude Code.
// node setup.js status [--json] [--deep] [--claude-version] [--full-paths]
// node setup.js install | update | rollback | start
// node setup.js connect [--permissions] [--replace] | disconnect [--forget] | repair [--yes]
// node setup.js restore | uninstall | cleanup | shortcuts | verify-shortcuts | uninstall-check
const platform = require('./platform')
if (require.main === module || process.env.CAM_APPLY_PREFS === '1') platform.applyConfigDir()
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID,createHash} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {CLAUDE,DATA,SETTINGS,WIN,guard,read,writeAtomic,object,locked,settingsChange,restore,restoreFields,claude,wt,json} = require('./storage')
const engine = require('./engine')
const runtime = require('./runtime')
const connection = require('./connection')
const {files,baseFiles,nativeFiles,APP:app,PREVIOUS:previous} = engine
const DIST = platform.distribution(__dirname)

function shortcuts(action,dir=app) {
  // Installed applications own their shortcuts (installer, Applications folder or package). Portable only.
  if (DIST || !WIN || !fs.existsSync(path.join(dir,'native'))) return
  const isolated = process.env.CLAUDE_CONFIG_DIR && path.resolve(process.env.CLAUDE_CONFIG_DIR)!==path.join(require('node:os').homedir(),'.claude')
  if (isolated && !process.argv.includes('--shortcuts')) return
  const locations = isolated ? [path.join(DATA,'test-links')] : ['DesktopDirectory','Programs']
  for (const location of locations) {
    const result = spawnSync(path.join(dir,nativeFiles[0]),[action,location],{windowsHide:true,encoding:'utf8',timeout:15000})
    if (result.status!==0) throw Error(result.stderr || 'Check shortcut permissions for '+location)
  }
}
// Windows may briefly hold a just-written binary open for inspection.
function rename(from,to) {
  for (let attempt=0; ; attempt++) {
    try { fs.renameSync(from,to); return }
    catch (e) {
      if (!WIN || !['EPERM','EACCES','EBUSY'].includes(e.code) || attempt>=20) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,150)
    }
  }
}
function ensureManagerClosed() {
  const lock = object(read(path.join(DATA,'.server.json')))
  if (Number.isInteger(lock.pid) && lock.pid>0 && lock.pid!==process.pid) {
    let alive = false
    try { process.kill(lock.pid,0); alive = true } catch (e) { alive = e.code === 'EPERM' }
    if (alive) throw Error('Close the manager first (Help & diagnostics → Close the manager).')
  }
}

// ── engine ──────────────────────────────────────────────────────────────
function installEngine(action) {
  const installed = fs.existsSync(guard(app))
  const prior = fs.existsSync(guard(previous))
  if (installed) engine.check(app)
  if (prior) engine.check(previous)
  if (installed !== (action === 'update')) throw Error(installed?'Already installed. Use update.':'Install first.')
  if (path.resolve(__dirname) === app) throw Error('Update from an extracted release.')
  if (WIN && !fs.existsSync(path.join(__dirname,nativeFiles[0]))) {
    const build = spawnSync('pwsh.exe',['-NoProfile','-File',path.join(__dirname,'windows','build.ps1')],{stdio:'inherit'})
    if (build.status!==0) throw Error('Build the launcher with PowerShell 7, or download the Windows release.')
  }
  const stage = path.join(DATA,'stage-'+randomUUID())
  try {
    for (const f of files) {
      const dest = path.join(stage,f)
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700})
      fs.copyFileSync(path.join(__dirname,f),dest)
    }
    writeAtomic(path.join(stage,'.managed'),json(engine.manifest(__dirname)))
    engine.check(stage)
    for (const f of files.filter(f=>f.endsWith('.js'))) {
      if (spawnSync(process.execPath,['--check',path.join(stage,f)]).status !== 0) throw Error('Invalid '+f)
    }
    if (installed) {
      if (prior) fs.rmSync(previous,{recursive:true})
      rename(app,previous)
    }
    try { rename(stage,app) } catch (e) { if (installed) rename(previous,app); throw e }
  } finally { fs.rmSync(stage,{recursive:true,force:true}) }
  if (WIN) {
    const current = read(path.join(DATA,'node-path.txt'))
    if (!current || !fs.existsSync(current.trim())) writeAtomic(path.join(DATA,'node-path.txt'),process.execPath)
    shortcuts('install')
  }
}
// Install or refresh the engine from this copy when it is missing or differs. Never touches settings.
function ensureEngine() {
  const st = engine.state()
  if (st.state === 'modified') throw Object.assign(Error(st.message),{code:'engine-modified'})
  if (path.resolve(__dirname) === app) return 'current'
  if (st.state === 'missing') { installEngine('install'); return 'installed' }
  let source = null
  try { source = json(engine.manifest(__dirname)) } catch { source = null }
  if (st.version === platform.VERSION && (!source || read(path.join(app,'.managed')) === source)) return 'current'
  installEngine('update')
  return 'updated'
}

// ── connection ──────────────────────────────────────────────────────────
function plannedRuntime() {
  const b = runtime.bundled()
  return b ? {exe:path.join(runtime.targetDir(b.manifest),b.manifest.binary), bundled:true, version:b.manifest.node}
    : {exe:process.execPath, bundled:false, version:process.version}
}
function withPermissionHooks(hooksRaw, exe) {
  const hooks = hooksRaw === undefined ? {} : JSON.parse(JSON.stringify(hooksRaw))
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) throw Error('Invalid hooks')
  const command = connection.buildCommand(exe,engine.PERMISSION)
  for (const event of ['SessionStart','UserPromptSubmit','Stop']) {
    const groups = hooks[event] ?? []
    if (!Array.isArray(groups)) throw Error('Invalid hook group')
    for (const g of groups) for (const h of Array.isArray(g?.hooks) ? g.hooks : []) if (connection.isPermissionHook(h?.command)) h.command = command
    if (!groups.some(g=>Array.isArray(g?.hooks) && g.hooks.some(h=>h?.command===command))) groups.push({hooks:[{type:'command',command}]})
    hooks[event] = groups
  }
  return hooks
}
// Describe exactly what Connect or Repair would write, without writing anything.
function planConnect({permissions = false} = {}) {
  const {state, settings, src} = connection.settingsState()
  if (state === 'invalid') throw Object.assign(Error('settings.json is not a valid JSON object. Fix or restore it before connecting.'),{code:'settings-invalid'})
  const rt = plannedRuntime()
  const command = connection.buildCommand(rt.exe,engine.RENDERER)
  const current = settings.statusLine
  const existing = current === undefined ? 'none'
    : current && typeof current === 'object' && typeof current.command === 'string' && connection.isRenderer(current.command) ? 'managed' : 'third-party'
  // Keep options the user set on this manager's own entry (padding, refreshInterval).
  const statusLine = {...(existing === 'managed' ? current : {}), type:'command', command}
  const hadHooks = Object.values(settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {})
    .some(groups => Array.isArray(groups) && groups.some(g => Array.isArray(g?.hooks) && g.hooks.some(h => connection.isPermissionHook(h?.command))))
  const hooks = permissions || hadHooks ? withPermissionHooks(settings.hooks, rt.exe) : undefined
  return {
    revision:createHash('sha256').update(src ?? '').digest('hex'),
    settingsFile:SETTINGS, configDir:CLAUDE, existing,
    previous: existing === 'third-party' ? connection.maskSecrets(typeof current?.command === 'string' ? current.command : JSON.stringify(current)).slice(0,300) : null,
    statusLine, hooks, permissions:!!hooks,
    changes:{statusLine: JSON.stringify(current) !== JSON.stringify(statusLine), hooks: !!hooks && JSON.stringify(settings.hooks) !== JSON.stringify(hooks)},
    runtime:rt, engine:engine.state(),
  }
}
function connect({permissions = false, replace = false, revision} = {}) {
  const plan = planConnect({permissions})
  if (revision !== undefined && revision !== plan.revision) throw Error('Settings changed. Review the connection plan again.')
  if (plan.existing === 'third-party' && !replace) throw Object.assign(Error('Another status line is configured. Confirm replacing it (command line: --replace). It is backed up and restored on disconnect.'),{code:'third-party'})
  ensureEngine()
  const exe = plan.runtime.bundled ? runtime.deploy() : plan.runtime.exe
  if (path.resolve(exe) !== path.resolve(plan.runtime.exe)) throw Error('Unexpected runtime location: ' + exe)
  const fields = {}
  if (plan.changes.statusLine) fields.statusLine = plan.statusLine
  if (plan.changes.hooks) fields.hooks = plan.hooks
  if (Object.keys(fields).length) settingsChange(fields, plan.revision)
  if (WIN) writeAtomic(path.join(DATA,'node-path.txt'),exe)
  platform.rememberConfigDir(CLAUDE)
  collectRuntimes()
  return {ok:true, changed:Object.keys(fields), runtime:exe}
}
function repair(revision) {
  const plan = planConnect({})
  if (plan.existing !== 'managed') throw Object.assign(Error(plan.existing === 'none' ? 'Not connected. Use Connect.' : 'Another status line is configured. Use Connect to replace it.'),{code:'not-connected'})
  return connect({replace:false, revision:revision ?? plan.revision})
}
function disconnect({forget = false} = {}) {
  const result = restoreFields(['statusLine','hooks'],{forget})
  collectRuntimes()
  return {ok:true, ...result}
}
// Runtime folders referenced by any known Claude configuration are kept.
function collectRuntimes() {
  const referenced = new Set([process.execPath])
  const dirs = new Set([CLAUDE, ...platform.readPrefs().knownConfigDirs])
  for (const dir of dirs) {
    const file = path.join(dir,'settings.json')
    let settings
    try {
      if (!fs.statSync(file, {throwIfNoEntry:false})) continue
      if (fs.statSync(file).size > 8 << 20) return []
      settings = JSON.parse(fs.readFileSync(file,'utf8').replace(/^﻿/,''))
    } catch { return [] }  // unreadable: keep every runtime
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
    const commands = [settings?.statusLine?.command]
    for (const groups of Object.values(settings?.hooks && typeof settings.hooks === 'object' ? settings.hooks : {}))
      for (const g of Array.isArray(groups) ? groups : []) for (const h of Array.isArray(g?.hooks) ? g.hooks : []) commands.push(h?.command)
    for (const c of commands) {
      if (typeof c !== 'string') continue
      const {exe} = connection.targets(c)
      if (exe) referenced.add(exe)
      // Wrapped commands can refer to persistent runtimes too. Keep them if attribution is uncertain.
      if (!exe && c.toLowerCase().includes('node')) return []
    }
  }
  try { return runtime.collect(referenced) } catch { return [] }
}

// ── maintenance ─────────────────────────────────────────────────────────
function rollback() {
  if (!fs.existsSync(guard(app))) throw Error('Install first.')
  engine.check(app)
  if (!fs.existsSync(guard(previous))) throw Error('No previous installation.')
  engine.check(previous)
  const legacy = WIN && !fs.existsSync(path.join(previous,'native'))
  if (legacy) shortcuts('remove')
  const tmp = path.join(DATA,'swap-'+randomUUID())
  rename(app,tmp)
  try {
    rename(previous,app)
    rename(tmp,previous)
  } catch (e) {
    if (fs.existsSync(app)) rename(app,previous)
    rename(tmp,app)
    throw e
  }
  if (!legacy) shortcuts('install')
}
function restoreAll(action = 'restore') {
  const installed = fs.existsSync(guard(app))
  if (installed) engine.check(app)
  if (fs.existsSync(guard(previous))) engine.check(previous)
  restore()
  if (action === 'uninstall') shortcuts('remove')
  const history = guard(path.join(DATA,'history'))
  if (fs.existsSync(history)) rename(history,history+'-'+randomUUID())
  if (action === 'uninstall') for (const dir of [app,previous]) if (fs.existsSync(dir)) fs.rmSync(dir,{recursive:true})
  collectRuntimes()
}

function maintain(action) {
  const read_only = ['verify-shortcuts','status','uninstall-check'].includes(action)
  if (!read_only) ensureManagerClosed()
  const flag = f => process.argv.includes(f)
  switch (action) {
    case 'shortcuts': case 'verify-shortcuts':
      if (!fs.existsSync(guard(app))) throw Error('Install first.')
      engine.check(app)
      return shortcuts(action==='shortcuts'?'install':'check')
    case 'install': case 'update':
      installEngine(action)
      return console.log('Installed in',app,'\nRun node setup.js connect to enable the renderer, then node setup.js start.')
    case 'rollback': rollback(); return console.log('Swapped the installed engine with the previous build.')
    case 'restore': case 'uninstall':
      restoreAll(action)
      return console.log('Restored managed configuration. Saved themes, backups and local data retained in',DATA)
    case 'connect': {
      const r = connect({permissions:flag('--permissions'), replace:flag('--replace')})
      return console.log(r.changed.length ? 'Status line configured. Restart Claude Code.' : 'Already connected; nothing changed.')
    }
    case 'disconnect': {
      const r = disconnect({forget:flag('--forget')})
      if (r.forgotten?.length) return console.log('Stopped managing:',r.forgotten.join(', '),'(left unchanged).')
      return console.log(r.restored.length ? 'Disconnected. Restored the previous '+r.restored.join(' and ')+'.' : 'Nothing to disconnect.')
    }
    case 'repair': {
      const plan = planConnect({})
      if (!flag('--yes')) {
        console.log(JSON.stringify({settingsFile:plan.settingsFile, existing:plan.existing, changes:plan.changes, statusLine:plan.statusLine, runtime:plan.runtime.exe, engine:plan.engine.state},null,2))
        return console.log('Run node setup.js repair --yes to apply these changes.')
      }
      const r = repair()
      return console.log(r.changed.length ? 'Repaired: '+r.changed.join(', ')+'. Restart Claude Code.' : 'Engine and runtime refreshed. Settings unchanged.')
    }
    case 'cleanup': return console.log('Removed unused runtime folders:', collectRuntimes().join(', ') || 'none')
    default: throw Error('Use status, install, update, start, connect [--permissions] [--replace], disconnect [--forget], repair [--yes], rollback, restore, uninstall or cleanup.')
  }
}
async function cli() {
  if (+process.versions.node.split('.')[0]<22) throw Error('Install Node.js 22 or newer.')
  const action = process.argv[2] || 'install'
  if (action === 'status' || action === 'uninstall-check') {
    const s = await connection.status({deep:process.argv.includes('--deep'), version:process.argv.includes('--claude-version'), sanitize:!process.argv.includes('--full-paths')})
    if (action === 'uninstall-check') { process.exitCode = s.statusLine.state === 'managed' ? (s.ledger.managed.includes('statusLine') ? 10 : 11) : 0; return }
    if (process.argv.includes('--json')) return console.log(JSON.stringify(s,null,2))
    console.log(`Claude Code: ${s.claude.installed ? 'found' : 'not found (preview available)'}\nConfiguration: ${s.config.dir} (${s.config.source})\nConnection: ${s.health}`)
    for (const i of s.issues) console.log(`  [${i.level}] ${i.message}`)
    return
  }
  if (action === 'start') {
    if (DIST) return require('./server.js')
    engine.check(app)
    if (WIN && fs.existsSync(path.join(app,'native')) && !process.argv.includes('--no-open')) {
      const current = read(path.join(DATA,'node-path.txt'))
      if (!current || !fs.existsSync(current.trim())) writeAtomic(path.join(DATA,'node-path.txt'),process.execPath)
    }
    process.argv.splice(2,1)
    return require(path.join(app,'server.js'))
  }
  console.log('Node',process.version,'| Claude Code',claude?'found':'missing (preview available)','| Windows Terminal',wt?'found':'unavailable')
  locked(()=>maintain(action))
}
// Exports first: setup.js start loads server.js, which requires this module.
module.exports = {files,baseFiles,nativeFiles,ensureEngine,planConnect,connect,repair,disconnect,rollback,restoreAll,collectRuntimes}
if (require.main===module) cli().catch(e => { console.error(e.message); process.exitCode = 1 })
