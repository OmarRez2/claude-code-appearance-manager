'use strict'
// Connection, runtime, migration and update tests. Everything runs inside a temporary folder whose name contains
// spaces, Arabic text and an apostrophe; the real Claude settings and installed application are never touched.
const {test, after} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const {spawnSync, execFile} = require('node:child_process')

const WIN = process.platform === 'win32'
const root = fs.mkdtempSync(path.join(os.tmpdir(), "cam تجربة it's "))
const claudeDir = path.join(root, 'claude config')
const appHome = path.join(root, 'app home')
fs.mkdirSync(claudeDir, {recursive:true})
process.env.CLAUDE_CONFIG_DIR = claudeDir
process.env.CAM_APP_HOME = appHome
process.env.LOCALAPPDATA = path.join(root, 'local')
process.env.CAM_NO_PREVIEW = '1'
after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:5}))

const repo = path.join(__dirname, '..')
const {files} = require('../engine')
const connection = require('../connection')
const SETTINGS = path.join(claudeDir, 'settings.json')
const settings = () => JSON.parse(fs.readFileSync(SETTINGS, 'utf8'))
const writeSettings = v => fs.writeFileSync(SETTINGS, JSON.stringify(v, null, 2))
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

// A copy laid out like an installed application: payload, distribution.json and a pinned runtime.
function makeDist(dir) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), {recursive:true})
    fs.copyFileSync(path.join(repo, f), path.join(dir, f))
  }
  const binary = WIN ? 'node.exe' : 'bin/node'
  fs.mkdirSync(path.join(dir, 'runtime', path.dirname(binary)), {recursive:true})
  fs.copyFileSync(process.execPath, path.join(dir, 'runtime', binary))
  fs.writeFileSync(path.join(dir, 'runtime', 'RUNTIME.json'), JSON.stringify({node:process.version, platform:process.platform, arch:process.arch, binary, sha256:sha(process.execPath)}))
  fs.writeFileSync(path.join(dir, 'distribution.json'), JSON.stringify({kind:WIN ? 'windows-installer' : 'deb', version:require('../package.json').version, arch:process.arch}))
  return dir
}
const dist = makeDist(path.join(root, 'Program Files', "Claude Code Appearance Manager"))
function run(dir, args, ok = true) {
  const r = spawnSync(process.execPath, [path.join(dir, 'setup.js'), ...args], {encoding:'utf8', timeout:120000, env:process.env})
  assert.equal(r.status === 0, ok, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`)
  return r
}
const status = (dir = dist) => JSON.parse(run(dir, ['status', '--json', '--full-paths', '--deep']).stdout)

// Shells Claude Code may use for status line commands on this platform.
function shells() {
  const list = []
  const exists = f => { try { return fs.statSync(f).isFile() } catch { return false } }
  if (WIN) {
    const git = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'].find(exists)
    list.push(['Git Bash', git, c => [git, ['-c', c]]])
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    list.push(['Windows PowerShell 5.1', exists(ps) && ps, c => [ps, ['-NoProfile', '-NonInteractive', '-Command', c]]])
    // PowerShell 7 is often an App Execution Alias, which cannot be stat()ed: probe by running it.
    const pwsh = spawnSync('pwsh.exe', ['-NoProfile', '-Command', 'exit 0'], {timeout:30000}).status === 0 && 'pwsh.exe'
    list.push(['PowerShell 7', pwsh, c => [pwsh, ['-NoProfile', '-NonInteractive', '-Command', c]]])
    const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    list.push(['cmd.exe', exists(cmd) && cmd, c => [cmd, ['/d', '/s', '/c', `"${c}"`], {windowsVerbatimArguments:true}]])
  } else {
    for (const [name, file] of [['sh', '/bin/sh'], ['bash', '/bin/bash'], ['zsh', '/bin/zsh']]) list.push([name, exists(file) && file, c => [file, ['-c', c]]])
  }
  return list
}
const sample = JSON.stringify({model:{display_name:'Opus'}, session_id:'t1', workspace:{current_dir:root}, context_window:{used_percentage:42, context_window_size:200000}})
function runThroughShells(t, command) {
  for (const [name, file, mk] of shells()) {
    if (!file) { t.diagnostic(`SKIPPED ${name}: not installed`); continue }
    const [exe, args, extra] = mk(command)
    const r = spawnSync(exe, args, {input:sample, encoding:'utf8', timeout:30000, ...extra})
    assert.equal(r.status, 0, `${name}: ${r.stderr}`)
    assert.match(r.stdout, /Opus/, `${name} rendered output`)
    t.diagnostic(`PASSED ${name}`)
  }
}

test('Windows command form parses identically in every shell and refuses unsafe characters', () => {
  const cmd = connection.buildCommand("C:\\Users\\Jane Doe\\AppData\\Local\\it's عربي\\node.exe", 'D:\\cfg\\statusline.js', true)
  assert.equal(cmd, `C:"/Users/Jane Doe/AppData/Local/it's عربي/node.exe" D:"/cfg/statusline.js"`)
  for (const bad of ['C:\\a$b\\node.exe', 'C:\\a`b\\node.exe', 'C:\\100%\\node.exe', 'C:\\a\u201cb\\node.exe', '\\\\server\\share\\node.exe'])
    assert.throws(() => connection.buildCommand(bad, 'C:\\x.js', true), /character|UNC/)
  assert.equal(connection.buildCommand("/home/o'neil/node", '/x y/s.js', false), `'/home/o'\\''neil/node' '/x y/s.js'`)
  const parsed = connection.parseCommand(cmd)
  assert.deepEqual(parsed.words, ["C:/Users/Jane Doe/AppData/Local/it's عربي/node.exe", 'D:/cfg/statusline.js'])
  assert.equal(parsed.style, 'drive-quoted')
  assert.equal(connection.parseCommand('"C:/node.exe" "C:/s.js"').style, 'quoted-first')
  assert.equal(connection.parseCommand('node s.js | tee x').complex, true)
  assert.equal(connection.parseCommand("'/usr/bin/node' '/h/s.js'").words[1], '/h/s.js')
})

test('a confirmed plan cannot replace newer edits or silently take over a wrapper', () => {
  const setup = require('../setup')
  const plan = setup.planConnect()
  const external = {statusLine:{type:'command', command:plan.statusLine.command + ' --other'}}
  writeSettings(external)
  assert.equal(setup.planConnect().existing, 'third-party')
  assert.throws(() => setup.connect({replace:true, revision:plan.revision}), /Settings changed/)
  assert.deepEqual(settings(), external)
  fs.unlinkSync(SETTINGS)
})

test('preview mode: nothing configured, no settings file is created', () => {
  const s = status()
  assert.equal(s.health, 'not-connected')
  assert.equal(s.config.settings, 'missing')
  assert.equal(s.statusLine.state, 'none')
  assert.ok(!fs.existsSync(SETTINGS))
  assert.ok(!fs.existsSync(path.join(claudeDir, 'appearance-manager-data', 'app')), 'status must not install anything')
})

test('connect refuses to replace a third-party status line without consent, then replaces and restores it', t => {
  const theirs = {type:'command', command:'~/bin/my-status --token=abc123', padding:2}
  writeSettings({model:'opus', statusLine:theirs, hooks:{Stop:[{hooks:[{type:'command', command:'echo done'}]}]}})
  assert.equal(status().health, 'third-party')
  const refused = run(dist, ['connect'], false)
  assert.match(refused.stderr, /--replace/)
  assert.deepEqual(settings().statusLine, theirs)
  run(dist, ['connect', '--replace'])
  const s = status()
  assert.equal(s.health, 'connected', JSON.stringify(s.issues))
  assert.equal(s.runtime.kind, 'managed')
  assert.equal(s.runtime.verified, true)
  assert.ok(s.runtime.path.startsWith(path.join(appHome, 'runtime')), s.runtime.path)
  assert.equal(settings().model, 'opus')
  assert.deepEqual(settings().hooks, {Stop:[{hooks:[{type:'command', command:'echo done'}]}]}, 'hooks untouched without --permissions')
  runThroughShells(t, settings().statusLine.command)
  run(dist, ['disconnect'])
  assert.deepEqual(settings().statusLine, theirs)
  assert.equal(settings().model, 'opus')
  assert.equal(status().health, 'third-party')
})

test('status line survives removal of the application folder and diagnoses missing runtime and renderer', t => {
  writeSettings({})
  run(dist, ['connect', '--permissions'])
  const command = settings().statusLine.command
  const copy = path.join(root, 'moved app')
  fs.cpSync(dist, copy, {recursive:true})
  fs.rmSync(dist, {recursive:true})
  runThroughShells(t, command)
  fs.cpSync(copy, dist, {recursive:true})
  const hookCmd = settings().hooks.Stop[0].hooks[0].command
  assert.ok(connection.isPermissionHook(hookCmd))
  const exe = connection.targets(command).exe
  const parked = exe + '.parked'
  fs.renameSync(exe, parked)
  let s = status()
  assert.equal(s.health, 'broken')
  assert.ok(s.issues.some(i => i.code === 'runtime-missing'))
  fs.renameSync(parked, exe)
  const renderer = path.join(claudeDir, 'appearance-manager-data', 'app', 'statusline.js')
  fs.renameSync(renderer, renderer + '.parked')
  s = status()
  assert.ok(s.issues.some(i => i.code === 'renderer-missing'))
  fs.renameSync(renderer + '.parked', renderer)
  assert.equal(status().health, 'connected')
})

test('external edits are detected and never overwritten by disconnect', () => {
  const current = settings()
  writeSettings({...current, statusLine:{type:'command', command:'echo mine'}})
  assert.equal(status().health, 'conflict')
  const r = run(dist, ['disconnect'], false)
  assert.match(r.stderr, /External change/)
  assert.equal(settings().statusLine.command, 'echo mine')
  run(dist, ['disconnect', '--forget'])
  assert.equal(settings().statusLine.command, 'echo mine')
  assert.equal(status().health, 'third-party')
})

test('diagnostics never reveal secrets from another status line command', () => {
  for (const command of ['API_KEY=sk-ant-0123456789abcdef0123456789abcdef node x.js', 'curl -H "Authorization: Bearer abcdefabcdefabcdefabcdefabcdefabcdef" x', 'C:/tools/my-status.exe --token=zz-hidden-9'])
  {
    writeSettings({statusLine:{type:'command', command}})
    const out = run(dist, ['status', '--json']).stdout
    for (const secret of ['sk-ant-0123', 'abcdefabcdef', 'zz-hidden-9', 'Bearer']) assert.ok(!out.includes(secret), `${secret} leaked for ${command}`)
    assert.equal(JSON.parse(out).statusLine.state, 'third-party')
  }
  assert.equal(JSON.parse(run(dist, ['status', '--json']).stdout).statusLine.program, 'my-status.exe')
})

test('broken settings are reported and never rewritten', () => {
  fs.writeFileSync(SETTINGS, '{"marker": "zz-private-7731", ')
  const s = status()
  assert.equal(s.health, 'settings-invalid')
  assert.ok(!JSON.stringify(s).includes('zz-private-7731'), 'settings content is not echoed')
  run(dist, ['connect'], false)
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), '{"marker": "zz-private-7731", ')
})

test('migration: a 1.0.x connection using system Node is detected and repaired to the bundled runtime with consent', t => {
  writeSettings({theme:'dark'})
  const portable = path.join(root, 'portable 1.0.1')
  fs.mkdirSync(portable)
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(portable, f)), {recursive:true}); fs.copyFileSync(path.join(repo, f), path.join(portable, f)) }
  run(portable, ['connect'])
  // Rewrite the command in the 1.0.1 Windows form, which PowerShell cannot parse.
  const s0 = settings()
  const {exe, script} = connection.targets(s0.statusLine.command)
  const legacy = WIN ? `"${exe.replaceAll('\\', '/')}" "${script.replaceAll('\\', '/')}"` : s0.statusLine.command
  const book = path.join(claudeDir, 'appearance-manager-data', 'restore.json')
  const ledger = JSON.parse(fs.readFileSync(book, 'utf8'))
  ledger.fields.statusLine.value = {type:'command', command:legacy}
  fs.writeFileSync(book, JSON.stringify(ledger))
  writeSettings({...s0, statusLine:{type:'command', command:legacy}})
  const before = status()
  assert.equal(before.runtime.kind, 'system')
  assert.ok(before.issues.some(i => i.code === 'system-runtime'))
  if (WIN) assert.ok(before.issues.some(i => i.code === 'shell-compat'))
  const dry = run(dist, ['repair'])
  assert.match(dry.stdout, /repair --yes/)
  assert.equal(settings().statusLine.command, legacy, 'dry run changes nothing')
  run(dist, ['repair', '--yes'])
  const after = status()
  assert.equal(after.health, 'connected', JSON.stringify(after.issues))
  assert.equal(after.runtime.kind, 'managed')
  assert.equal(settings().theme, 'dark')
  runThroughShells(t, settings().statusLine.command)
  run(dist, ['disconnect'])
  assert.equal(settings().statusLine, undefined)
  assert.equal(settings().theme, 'dark')
})

test('saved configuration folder applies to desktop launches without CLAUDE_CONFIG_DIR', () => {
  fs.mkdirSync(appHome, {recursive:true})
  fs.writeFileSync(path.join(appHome, 'prefs.json'), JSON.stringify({claudeConfigDir:claudeDir}))
  const env = {...process.env}
  delete env.CLAUDE_CONFIG_DIR
  const r = spawnSync(process.execPath, [path.join(dist, 'setup.js'), 'status', '--json', '--full-paths'], {encoding:'utf8', env})
  const s = JSON.parse(r.stdout)
  assert.equal(s.config.source, 'preferences')
  assert.equal(path.resolve(s.config.dir), path.resolve(claudeDir))
})

test('install.sh forwards every argument', {skip:WIN && !fs.existsSync('C:\\Program Files\\Git\\bin\\sh.exe') && 'no POSIX shell'}, () => {
  const sh = WIN ? 'C:\\Program Files\\Git\\bin\\sh.exe' : '/bin/sh'
  const r = spawnSync(sh, [path.join(repo, 'install.sh'), 'status', '--json', '--full-paths'], {encoding:'utf8', env:process.env})
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).schema, 1)
})

test('unused runtime folders are collected; referenced ones are kept', () => {
  writeSettings({})
  run(dist, ['connect'])
  const rt = path.join(appHome, 'runtime')
  fs.mkdirSync(path.join(rt, 'node18-' + process.platform + '-' + process.arch))
  fs.mkdirSync(path.join(rt, '.stage-00000000-0000-0000-0000-000000000000'))
  fs.mkdirSync(path.join(rt, '.stage-personal'))
  run(dist, ['cleanup'])
  assert.ok(fs.existsSync(path.join(rt, '.stage-personal')))
  const left = fs.readdirSync(rt)
  assert.deepEqual(left.filter(n => n.startsWith('node')), [`node${process.versions.node.split('.')[0]}-${process.platform}-${process.arch}`])
  assert.ok(!left.includes('.stage-00000000-0000-0000-0000-000000000000'))
  const other = path.join(root, 'other config')
  fs.mkdirSync(other)
  const legacy = path.join(rt, 'node20-' + process.platform + '-' + process.arch)
  fs.mkdirSync(legacy)
  require('../platform').rememberConfigDir(other)
  fs.writeFileSync(path.join(other, 'settings.json'), JSON.stringify({statusLine:{command:connection.buildCommand(path.join(legacy, 'node'), path.join(other, 'script.js'))}}))
  run(dist, ['cleanup'])
  assert.ok(fs.existsSync(legacy), 'another configuration still references the runtime')
  run(dist, ['disconnect'])
})

test('update check selects the matching asset and verifies checksums', async () => {
  const update = require('../update')
  assert.equal(update.newer('1.2.0', '1.1.9'), true)
  assert.equal(update.newer('1.1.0', '1.1.0'), false)
  assert.equal(update.assetName('2.0.0', {kind:'windows-installer', arch:'arm64'}), 'claude-code-appearance-manager-2.0.0-windows-arm64-setup.exe')
  assert.equal(update.assetName('2.0.0', {kind:'deb', arch:'x64'}), 'claude-code-appearance-manager-2.0.0-linux-amd64.deb')
  assert.equal(update.assetName('2.0.0', {kind:'appimage', arch:'arm64'}), 'claude-code-appearance-manager-2.0.0-linux-aarch64.AppImage')
  assert.equal(update.assetName('2.0.0', {kind:'macos-app', arch:'x64'}), 'claude-code-appearance-manager-2.0.0-macos-x64.dmg')
  const payload = Buffer.from('portable archive bytes')
  const name = update.assetName('9.9.9', null)
  let sums = `${crypto.createHash('sha256').update(payload).digest('hex')}  ${name}\n`
  let assetUrl = null
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}/`
    if (req.url === '/latest') return res.end(JSON.stringify({tag_name:'v9.9.9', body:'Notes', draft:false, prerelease:false,
      assets:[{name, size:payload.length, browser_download_url:assetUrl || base + 'asset'}, {name:'SHA256SUMS', size:sums.length, browser_download_url:base + 'sums'}]}))
    if (req.url === '/asset') return res.end(payload)
    if (req.url === '/sums') return res.end(sums)
    res.statusCode = 404; res.end()
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  try {
    const code = `const u=require(${JSON.stringify(path.join(repo, 'update.js'))});(async()=>{const i=await u.check();const f=await u.download(i);console.log(JSON.stringify({i,f}))})().catch(e=>{console.error(e.message);process.exit(3)})`
    const env = {...process.env, CAM_UPDATE_TEST_BASE:`http://127.0.0.1:${server.address().port}/`}
    // Asynchronous: the mock server runs on this test's event loop.
    const node = env2 => new Promise(resolve => execFile(process.execPath, ['-e', code], {encoding:'utf8', env:env2, timeout:30000}, (err, stdout, stderr) => resolve({status:err ? (err.code ?? 1) : 0, stdout, stderr})))
    const ok = await node(env)
    assert.equal(ok.status, 0, ok.stderr)
    const {i, f} = JSON.parse(ok.stdout)
    assert.equal(i.newer, true)
    assert.equal(i.asset.name, name)
    assert.ok(f.startsWith(path.join(appHome, 'updates')))
    fs.appendFileSync(f, 'changed')
    assert.throws(() => update.open(f, i.checksum), /changed after download/)
    sums = `${'0'.repeat(64)}  ${name}\n`
    const bad = await node(env)
    assert.equal(bad.status, 3)
    assert.match(bad.stderr, /does not match the published checksum/)
    sums = `${crypto.createHash('sha256').update(payload).digest('hex')}  ${name}\n`
    assetUrl = 'https://downloads.example.com/asset'
    const evil = await node(env)
    assert.equal(evil.status, 3)
    assert.match(evil.stderr, /outside GitHub/)
  } finally { server.close() }
})
