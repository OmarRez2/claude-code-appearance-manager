'use strict'
const {test,after} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync,spawn} = require('node:child_process')
const {once} = require('node:events')
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cam test '))
process.env.CLAUDE_CONFIG_DIR=root
process.env.CAM_APP_HOME=path.join(root,'app home')
process.env.LOCALAPPDATA=path.join(root,'local')
delete process.env.CAM_NO_PREVIEW
if (process.platform==='win32') {
  // Detection fixtures only. Never start the terminal or a Claude session.
  fs.writeFileSync(path.join(root,'wt.exe'),'')
  fs.writeFileSync(path.join(root,'claude.exe'),'')
  process.env.PATH=root+path.delimiter+process.env.PATH
}
const {DATA,SETTINGS,CONFIG_FILE,THEME_FILE,FRAGMENT_FILE,CACHE_DIR,read,writeAtomic,json}=require('../storage')
const {render,DEFAULT_CONFIG,width,BAR_STYLES,normalizeConfig} = require('../statusline')
const presets = require('../presets').buildPresets(DEFAULT_CONFIG)
const run = (file,args=[],input='',success=true)=>{
  const result=spawnSync(process.execPath,[file,...args],{input,encoding:'utf8',timeout:60000})
  assert.equal(result.status===0,success,result.stderr)
  return result.stdout
}
const setup=(...args)=>run('setup.js',args)
const plain=s=>s.replace(/\x1b\[[\d;]*m/g,'')
const current=()=>JSON.parse(read(SETTINGS))
const session={model:{display_name:'Demo'},session_id:'test',cost:{total_cost_usd:3.52},context_window:{used_percentage:42,context_window_size:100000,current_usage:{input_tokens:42000}},rate_limits:{five_hour:{used_percentage:65},seven_day:{used_percentage:27}}}
after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}))
test('all presets, bar styles, palettes and widths',()=>{
  assert.equal(presets.length,7)
  for(const {config} of presets) for(const style of Object.keys(BAR_STYLES)) for(const cols of [16,40,100,240]){
    const c=structuredClone(config)
    c.statusline.bar.style=style
    if (cols===100) {c.statusline.colorMode='256';c.statusline.glyphs='ascii'}
    const text=render(session,cols,c)
    assert.ok(text.split('\n').every(line=>width(line)<=cols))
    if(cols===240) for (const value of ['42%','58%','65%','27%','$3.52','Demo']) assert.ok(plain(text).includes(value),value)
  }
  assert.deepEqual(normalizeConfig({statusline:{rows:[{items:[{id:'constructor'},{id:'model'},{id:'model'}]}]}}).statusline.rows[0].items,[{id:'model'}])
  assert.ok(!render({model:{display_name:'Demo\x1b]title\x07'}},100).includes('\x1b]'))
})
test('install, malformed settings, hook integration, updates and rollback',()=>{
  writeAtomic(SETTINGS,'{broken')
  setup('install')
  if(process.platform==='win32'){
    setup('shortcuts','--shortcuts')
    setup('verify-shortcuts','--shortcuts')
    const shortcut=path.join(DATA,'test-links','Claude Code Appearance Manager.lnk')
    assert.ok(fs.existsSync(shortcut))
    const version=require('../package.json').version
    const binary=path.join(DATA,'app','native','Claude Code Appearance Manager.exe')
    const info=spawnSync('powershell.exe',['-NoProfile','-Command','(Get-Item -LiteralPath $env:CAM_EXE).VersionInfo.FileVersion'],
      {env:{...process.env,CAM_EXE:binary},encoding:'utf8'})
    assert.equal(info.stdout.trim(),version+'.0')

  }
  run('setup.js',['connect'],'',false)
  assert.equal(read(SETTINGS),'{broken')
  const src='{"nested":{"theme":"retain"},"statusLine":{"type":"command","command":"previous"},"theme":"light"}'
  writeAtomic(SETTINGS,src)
  setup('connect','--permissions','--replace')
  assert.match(current().statusLine.command,/statusline.js/)
  assert.equal(current().hooks.Stop.length,1)
  assert.ok(fs.readdirSync(path.join(DATA,'backups')).some(f=>read(path.join(DATA,'backups',f))===src))
  run('server.js',['--apply-preset','compact'])
  const config=read(CONFIG_FILE)
  setup('update')
  setup('rollback')
  assert.equal(config,read(CONFIG_FILE))
  assert.match(run(path.join(DATA,'app','server.js'),['--print-preview','200']),/Opus/)
})
test('hook, deduplicated transcript usage, redacted preview and stdin',()=>{
  const transcript=path.join(root,'example.jsonl')
  const event=out=>JSON.stringify({type:'assistant',message:{id:'x',usage:{input_tokens:11,output_tokens:out}}})+'\n'
  writeAtomic(transcript,event(4)+event(8))
  run('permission.js',[],json({session_id:'test',permission_mode:'plan'}))
  const out=plain(run('statusline.js',[],json({...session,transcript_path:transcript,secret:'do-not-save'})))
  assert.match(out,/Plan/)
  assert.match(out,/11 in \/ 8 out/)
  const sample=read(path.join(CACHE_DIR,'last-input.json'))
  assert.ok(!sample.includes('do-not-save')&&!sample.includes(transcript))
  assert.equal(JSON.parse(sample).totals.output,8)
  fs.appendFileSync(transcript,event(9))
  const next=plain(run('statusline.js',[],json({...session,transcript_path:transcript})))
  assert.match(next,/11 in \/ 9 out/)
  assert.ok(!fs.readdirSync(CACHE_DIR).some(name=>read(path.join(CACHE_DIR,name)).includes('example.jsonl')))
})
test('loopback access, previews, theme library, activate, apply and undo',async t=>{
  const child=spawn(process.execPath,['setup.js','start','--no-open'],{stdio:['ignore','pipe','inherit']})
  t.after(()=>{if(child.exitCode===null) child.kill()})
  const link=new URL(String((await once(child.stdout,'data'))[0]).trim())
  const token=link.hash.slice(1)
  const send=(key,body,headers={})=>fetch(link.origin+'/api/'+key,{headers:{'x-cc-token':token,...headers},method:body?'POST':'GET',body:JSON.stringify(body)})
  const api=async(...args)=>{
    const res=await send(...args)
    const obj=await res.json()
    assert.equal(res.status,200,obj.error)
    assert.notEqual(obj.ok,false,obj.error)
    return obj
  }
  assert.equal(link.hostname,'127.0.0.1')
  assert.ok(!(await (await fetch(link.origin)).text()).includes(token))
  assert.equal((await fetch(link.origin+'/api/state')).status,403)
  assert.equal((await send('state',undefined,{origin:'https://example.org'})).status,403)
  assert.equal((await fetch(link.origin+'/server.js')).status,404)
  assert.equal((await send('validate',{config:{}})).status,400)
  assert.equal((await send('validate',{config:{statusline:{},padding:'x'.repeat(1<<20)}})).status,413)
  const state=await api('state')
  assert.equal(state.active.name,'Compact')
  assert.equal(state.connected,true)
  const config=state.presets[0].config
  config.theme.overrides.claude='#aabbcc'
  config.terminal.fontSize=17
  config.statusline.colors.model='#010203'
  for (const [sample,value] of [['live','Demo'],['busy','92%'],['fresh','Thinking OFF']]){
    const {ansi}=await api('preview',{config,sample,cols:200})
    assert.ok(ansi.includes(value),value)
    assert.ok(ansi.includes('38;2;1;2;3'))
  }
  const saved=await api('themes/save',{config})
  await api('themes/save',{config:{...config,name:'Renamed'},id:saved.id})
  assert.equal((await api('state')).themes[0].name,'Renamed')
  await api('themes/delete',{id:saved.id})
  assert.equal((await api('state')).themes.length,0)
  await api('apply',{config})
  assert.equal(JSON.parse(read(THEME_FILE)).overrides.claude,'#aabbcc')
  assert.equal(state.terminalAvailable,process.platform==='win32')
  if(state.terminalAvailable) assert.equal(JSON.parse(read(FRAGMENT_FILE)).profiles[0].font.size,17)
  else assert.ok(!FRAGMENT_FILE || !fs.existsSync(FRAGMENT_FILE))
  for (const route of ['activate','undo','history/restore']) assert.equal((await send(route,{})).status,400)
  await api('activate',{confirm:true})
  assert.equal(current().theme,'custom:appearance-manager')
  assert.equal(current().nested.theme,'retain')
  assert.equal((await api('undo',{confirm:true})).config.name,'Compact')
  const exit=once(child,'exit')
  await api('quit',{})
  await exit
})
test('restore preserves unrelated edits and rejects conflicts, uninstall preserves user data',()=>{
  const original=current()
  writeAtomic(SETTINGS,json({...original,theme:'changed'}))
  run('setup.js',['restore'],'',false)
  assert.equal(current().theme,'changed')
  writeAtomic(SETTINGS,json({...original,extra:true}))
  setup('restore')
  assert.deepEqual(current(),{nested:{theme:'retain'},statusLine:{type:'command',command:'previous'},theme:'light',extra:true})
  assert.equal(read(THEME_FILE),null)
  assert.equal(read(CONFIG_FILE),null)
  const other=path.join(DATA,'app','personal.txt')
  writeAtomic(other,'untouched')
  run('setup.js',['uninstall'],'',false)
  assert.equal(read(other),'untouched')
  fs.unlinkSync(other)
  setup('uninstall')
  assert.ok(!fs.existsSync(path.join(DATA,'app')))
  assert.ok(fs.existsSync(path.join(DATA,'backups')))
})
