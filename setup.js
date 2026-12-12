'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID,createHash} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {DATA,SETTINGS,WIN,guard,read,writeAtomic,object,locked,settingsChange,restore,claude,wt,json} = require('./storage')
const baseFiles = ['server.js','statusline.js','permission.js','presets.js','storage.js','setup.js','package.json','icon.ico',
  'public/icon.png','public/app.js','public/app.css','public/index.html','LICENSE','start.cmd','start.sh']
const nativeFiles = ['Claude Code Appearance Manager.exe','Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt'].map(name=>'native/'+name)
const files = WIN ? [...baseFiles,...nativeFiles] : baseFiles
const app = path.join(DATA,'app')
const previous = path.join(DATA,'previous')
function manifest(dir, inventory=files) {
  return Object.fromEntries(inventory.map(f=>[f,createHash('sha256').update(fs.readFileSync(guard(path.join(dir,f)))).digest('hex')]))
}
function check(dir) {
  const inventory = WIN && !fs.existsSync(path.join(dir,'native')) ? baseFiles : files
  if (read(path.join(dir,'.managed')) !== json(manifest(dir,inventory))) throw Error('Unrecognized or modified installation. Preserve it for manual review.')
  for (const name of fs.readdirSync(dir,{recursive:true})) {
    if (![...inventory,'.managed','public','native'].includes(name.replaceAll('\\','/'))) throw Error('Unexpected installation file: '+name)
  }
}
function shortcuts(action,dir=app) {
  if (!WIN || !fs.existsSync(path.join(dir,'native'))) return
  const isolated = process.env.CLAUDE_CONFIG_DIR && path.resolve(process.env.CLAUDE_CONFIG_DIR)!==path.join(require('os').homedir(),'.claude')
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
function maintain(action) {
  const lock = object(read(path.join(DATA,'.server.json')))
  if (action!=='verify-shortcuts' && Number.isInteger(lock.pid) && lock.pid>0) {
    try { process.kill(lock.pid,0); throw Error('Quit the manager in Help & support first.') }
    catch (e) { if (e.code !== 'ESRCH') throw e }
  }
  const installed = fs.existsSync(guard(app))
  const prior = fs.existsSync(guard(previous))
  if (installed) check(app)
  if (prior) check(previous)
  if (action === 'shortcuts' || action === 'verify-shortcuts') {
    if (!installed) throw Error('Install first.')
    return shortcuts(action==='shortcuts'?'install':'check')
  }
  if (action === 'restore' || action === 'uninstall') {
    restore()
    if (action==='uninstall') shortcuts('remove')
    const history = guard(path.join(DATA,'history'))
    if (fs.existsSync(history)) rename(history,history+'-'+randomUUID())
    if (action === 'uninstall') for (const dir of [app,previous]) {
      if (fs.existsSync(dir)) fs.rmSync(dir,{recursive:true})
    }
    console.log('Restored managed configuration. Saved themes, backups and local data retained in',DATA)
    return
  }
  if (action === 'install' || action === 'update') {
    if (installed !== (action === 'update')) throw Error(installed?'Already installed. Use update.':'Install first.')
    if (path.resolve(__dirname) === app) throw Error('Update from an extracted release.')
    if (WIN && !fs.existsSync(path.join(__dirname,nativeFiles[0]))) {
      const build = spawnSync('pwsh.exe',['-NoProfile','-File',path.join(__dirname,'windows','build.ps1')],{stdio:'inherit'})
      if (build.status!==0) throw Error('Build the launcher with PowerShell 7, or download the Windows release ZIP.')
    }
    const stage = path.join(DATA,'stage-'+randomUUID())
    for (const f of files) {
      const dest = path.join(stage,f)
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700})
      fs.copyFileSync(path.join(__dirname,f),dest)
    }
    writeAtomic(path.join(stage,'.managed'),json(manifest(__dirname)))
    check(stage)
    for (const f of files.filter(f=>f.endsWith('.js'))) {
      if (spawnSync(process.execPath,['--check',path.join(stage,f)]).status !== 0) throw Error('Invalid '+f)
    }
    if (installed) {
      if (prior) fs.rmSync(previous,{recursive:true})
      rename(app,previous)
    }
    try { rename(stage,app) } catch (e) { if (installed) rename(previous,app); throw e }
    if (WIN) {
      writeAtomic(path.join(DATA,'node-path.txt'),process.execPath)
      shortcuts('install')
    }
    console.log('Installed in',app,'\nRun node setup.js connect to enable the renderer, then node setup.js start.')
    return
  }
  if (!installed) throw Error('Install first.')
  if (action === 'rollback') {
    if (!prior) throw Error('No previous installation.')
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
    return
  }
  if (action === 'connect') {
    const quote = file => {
      if (WIN) {
        if (/["%!\x00-\x1f$\x60]/.test(file)) throw Error('Unsupported shell character in path')
        return '"'+file.replaceAll('\\','/')+'"'
      }
      return "'"+file.replaceAll("'","'\\''")+"'"
    }
    const command = f=>({type:'command',command:quote(process.execPath)+' '+quote(path.join(app,f))})
    const fields = {statusLine:command('statusline.js')}
    if (process.argv.includes('--permissions')) {
      const hooks = object(read(SETTINGS)).hooks ?? {}
      if (typeof hooks !== 'object' || Array.isArray(hooks)) throw Error('Invalid hooks')
      for (const event of ['SessionStart','UserPromptSubmit','Stop']) {
        const groups = hooks[event] ?? []
        const hook = command('permission.js')
        if (!Array.isArray(groups)) throw Error('Invalid hook group')
        if (!groups.some(g=>g.hooks?.some(h=>h.command===hook.command))) groups.push({hooks:[hook]})
        hooks[event]=groups
      }
      fields.hooks=hooks
    }
    settingsChange(fields)
    console.log('Status line configured. Restart Claude Code.')
    return
  }
  throw Error('Use install, connect [--permissions], start, update, rollback, restore or uninstall.')
}
if (require.main===module) {
  try {
    if (+process.versions.node.split('.')[0]<22) throw Error('Install Node.js 22 or newer.')
    const action = process.argv[2] || 'install'
    if (action==='start') {
      check(app)
      if (WIN && fs.existsSync(path.join(app,'native')) && !process.argv.includes('--no-open')) writeAtomic(path.join(DATA,'node-path.txt'),process.execPath)
      process.argv.splice(2,1)
      require(path.join(app,'server.js'))
    } else {
      console.log('Node',process.version,'| Claude Code',claude?'found':'missing (preview available)','| Windows Terminal',wt?'found':'unavailable')
      locked(()=>maintain(action))
    }
  } catch(e) { console.error(e.message); process.exitCode=1 }
}
module.exports = { files, baseFiles, nativeFiles }
