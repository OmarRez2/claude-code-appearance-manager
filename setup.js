'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID,createHash} = require('node:crypto')
const {spawnSync} = require('node:child_process')
const {DATA,SETTINGS,WIN,guard,read,writeAtomic,object,locked,settingsChange,restore,claude,wt,json} = require('./storage')
const files = ['server.js','statusline.js','permission.js','presets.js','storage.js','setup.js','package.json','icon.ico',
  'public/icon.png','public/app.js','public/app.css','public/index.html','LICENSE','start.cmd','start.sh']
const app = path.join(DATA,'app')
const previous = path.join(DATA,'previous')
function manifest(dir) {
  return Object.fromEntries(files.map(f=>[f,createHash('sha256').update(fs.readFileSync(guard(path.join(dir,f)))).digest('hex')]))
}
function check(dir) {
  if (read(path.join(dir,'.managed')) !== json(manifest(dir))) throw Error('Unrecognized or modified installation. Preserve it for manual review.')
  for (const name of fs.readdirSync(dir,{recursive:true})) {
    if (![...files,'.managed','public'].includes(name.replaceAll('\\','/'))) throw Error('Unexpected installation file: '+name)
  }
}
function maintain(action) {
  const lock = object(read(path.join(DATA,'.server.json')))
  if (Number.isInteger(lock.pid) && lock.pid>0) {
    try { process.kill(lock.pid,0); throw Error('Quit the manager in Help & support first.') }
    catch (e) { if (e.code !== 'ESRCH') throw e }
  }
  const installed = fs.existsSync(guard(app))
  const prior = fs.existsSync(guard(previous))
  if (installed) check(app)
  if (prior) check(previous)
  if (action === 'restore' || action === 'uninstall') {
    restore()
    const history = guard(path.join(DATA,'history'))
    if (fs.existsSync(history)) fs.renameSync(history,history+'-'+randomUUID())
    if (action === 'uninstall') for (const dir of [app,previous]) {
      if (fs.existsSync(dir)) fs.rmSync(dir,{recursive:true})
    }
    console.log('Restored managed configuration. Saved themes, backups and local data retained in',DATA)
    return
  }
  if (action === 'install' || action === 'update') {
    if (installed !== (action === 'update')) throw Error(installed?'Already installed. Use update.':'Install first.')
    if (path.resolve(__dirname) === app) throw Error('Update from an extracted release.')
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
      fs.renameSync(app,previous)
    }
    try { fs.renameSync(stage,app) } catch (e) { if (installed) fs.renameSync(previous,app); throw e }
    console.log('Installed in',app,'\nRun node setup.js connect to enable the renderer, then node setup.js start.')
    return
  }
  if (!installed) throw Error('Install first.')
  if (action === 'rollback') {
    if (!prior) throw Error('No previous installation.')
    const tmp = path.join(DATA,'swap-'+randomUUID())
    fs.renameSync(app,tmp)
    try {
      fs.renameSync(previous,app)
      fs.renameSync(tmp,previous)
    } catch (e) {
      if (fs.existsSync(app)) fs.renameSync(app,previous)
      fs.renameSync(tmp,app)
      throw e
    }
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
      process.argv.splice(2,1)
      require(path.join(app,'server.js'))
    } else {
      console.log('Node',process.version,'| Claude Code',claude?'found':'missing (preview available)','| Windows Terminal',wt?'found':'unavailable')
      locked(()=>maintain(action))
    }
  } catch(e) { console.error(e.message); process.exitCode=1 }
}
module.exports = { files }
