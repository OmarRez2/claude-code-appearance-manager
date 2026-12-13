'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const HOME = require('node:os').homedir()
const WIN = process.platform === 'win32'
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude')
if (!path.isAbsolute(CLAUDE)) throw Error('Use an absolute CLAUDE_CONFIG_DIR')
const DATA = path.join(CLAUDE, 'appearance-manager-data')
const CACHE_DIR = path.join(DATA, 'cache')
const SETTINGS = path.join(CLAUDE, 'settings.json')
const CONFIG_FILE = path.join(DATA, 'config.json')
const THEME_FILE = path.join(CLAUDE, 'themes', 'appearance-manager.json')
const THEME_SLUG = 'custom:appearance-manager'
const FRAGMENT_FILE = WIN && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows Terminal', 'Fragments', 'ClaudeAppearance', 'profile.json') : null
const outputs = { config: CONFIG_FILE, theme: THEME_FILE, ...(FRAGMENT_FILE ? {fragment: FRAGMENT_FILE} : {}) }
const ledger = path.join(DATA, 'restore.json')
const json = v => JSON.stringify(v, null, 2) + '\n'
function guard(file) {
  for (let p = file; p !== path.dirname(p); p = path.dirname(p)) {
    if (fs.lstatSync(p, {throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Refusing linked path: ' + p)
    if ([CLAUDE, HOME, process.env.LOCALAPPDATA].includes(p)) break
  }
  return file
}
function read(file) {
  try {
    guard(file)
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 8 * 1024 ** 2) throw Error('Expected regular file under 8 MiB: ' + file)
    return fs.readFileSync(file, 'utf8')
  } catch (e) { if (e.code === 'ENOENT') return null; throw e }
}
function writeAtomic(file, value) {
  guard(file)
  if (value === null) return fs.rmSync(file,{force:true})
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700})
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, value, {mode:0o600, flag:'wx', flush:true})
    fs.renameSync(tmp, file)
  } finally { fs.rmSync(tmp,{force:true}) }
}
function backup(file) {
  const original = read(file)
  if (original !== null) writeAtomic(path.join(DATA,'backups',crypto.randomUUID()+'-'+path.basename(file)),original)
}
function transaction(changes) {
  const before = changes.map(([file]) => [file, read(file)])
  let done = 0
  try {
    for (const [file, value] of changes) {
      if (read(file) !== before[done][1]) throw Error('File changed during write')
      writeAtomic(file, value)
      done++
    }
  } catch (e) {
    while (done) writeAtomic(...before[--done])
    throw e
  }
}
function locked(fn) {
  const lock = guard(path.join(DATA,'writing.lock'))
  fs.mkdirSync(DATA,{recursive:true,mode:0o700})
  fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
  try { return fn() } finally { fs.unlinkSync(lock) }
}
function object(src) {
  const o = JSON.parse((src ?? '{}').replace(/^\uFEFF/,''))
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw Error('Expected a JSON object')
  return o
}
const digest = text => text === null ? null : crypto.createHash('sha256').update(text).digest('hex')
function applyFiles(values) {
  const book = object(read(ledger))
  const changes = []
  for (const [key,value] of Object.entries(values)) {
    const file = outputs[key]
    const old = read(file)
    if (old === value) continue
    if (book[key] && book[key].hash !== digest(old)) throw Error('External change, review ' + file)
    if (!book[key]) book[key] = {original:old}
    book[key].hash = digest(value)
    changes.push([file,value])
  }
  transaction([[ledger,json(book)], ...changes])
}
function settingsChange(fields, revision) {
  const src = read(SETTINGS)
  if (revision !== undefined && digest(src ?? '') !== revision) throw Error('Settings changed. Review the connection plan again.')
  const s = object(src)
  const book = object(read(ledger))
  book.createdSettings ??= src === null
  book.fields ||= {}
  for (const [key,value] of Object.entries(fields)) {
    const entry = book.fields[key]
    if (entry && json(s[key]) !== json(entry.value)) throw Error('External change in ' + key)
    if (!entry) book.fields[key] = {original:s[key]}
    book.fields[key].value = value
    s[key] = value
  }
  if (src !== read(SETTINGS)) throw Error('Settings changed')
  backup(SETTINGS)
  transaction([[ledger,json(book)],[SETTINGS,json(s)]])
}
function releaseTheme() {
  const book = object(read(ledger))
  const entry = book.fields?.theme
  if (!entry) throw Error('Choose another theme in Claude Code before undoing.')
  const settings = object(read(SETTINGS))
  if (json(settings.theme) !== json(entry.value)) throw Error('External change in theme. Review before restoring.')
  settings.theme = entry.original
  delete book.fields.theme
  backup(SETTINGS)
  transaction([[ledger,json(book)],[SETTINGS,json(settings)]])
}
// Restore selected settings fields to their recorded originals (used by Disconnect). Fields edited outside the
// manager are reported, never overwritten. With forget, the manager stops tracking them and leaves them as they are.
function restoreFields(keys, {forget = false} = {}) {
  const book = object(read(ledger))
  const entries = keys.filter(k => book.fields?.[k])
  if (!entries.length) return {restored:[], conflicts:[]}
  const src = read(SETTINGS)
  const settings = object(src)
  const conflicts = entries.filter(k => json(settings[k]) !== json(book.fields[k].value))
  if (conflicts.length && !forget) throw Object.assign(Error('External change in ' + conflicts.join(', ') + '. Review before disconnecting.'), {code:'conflict', conflicts})
  if (!forget) for (const k of entries) settings[k] = book.fields[k].original
  for (const k of entries) delete book.fields[k]
  if (!Object.keys(book.fields).length) delete book.fields
  if (forget) { transaction([[ledger,json(book)]]); return {restored:[], forgotten:entries, conflicts} }
  if (src !== read(SETTINGS)) throw Error('Settings changed')
  backup(SETTINGS)
  const empty = book.createdSettings && !Object.values(settings).some(v=>v!==undefined)
  transaction([[ledger,json(book)],[SETTINGS,empty ? null : json(settings)]])
  return {restored:entries, conflicts:[]}
}
function restore() {
  const book = object(read(ledger))
  const changes = []
  if (book.fields) {
    const settings = object(read(SETTINGS))
    for (const key of ['theme','statusLine','hooks']) {
      const entry = book.fields[key]
      if (!entry) continue
      if (json(settings[key]) !== json(entry.value)) throw Error('External change in ' + key + '. Review before restoring.')
      settings[key] = entry.original
    }
    backup(SETTINGS)
    changes.push([SETTINGS,book.createdSettings && !Object.values(settings).some(v=>v!==undefined) ? null : json(settings)])
  }
  for (const [key,file] of Object.entries(outputs)) {
    if (!book[key]) continue
    if (book[key].hash !== digest(read(file))) throw Error('External change, review ' + file)
    backup(file)
    changes.push([file,book[key].original])
  }
  if (book.fragment && !FRAGMENT_FILE) throw Error('Restore on Windows with LOCALAPPDATA available')
  transaction([...changes,[ledger,null]])
}
function find(name) {
  // Desktop launches often start with a minimal PATH, so include the usual install locations.
  const extra = WIN ? [path.join(HOME,'.local','bin'), process.env.APPDATA && path.join(process.env.APPDATA,'npm')]
    : [path.join(HOME,'.local','bin'), path.join(HOME,'.claude','local'), '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME,'.npm-global','bin'), '/usr/bin']
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...extra.filter(Boolean)]
  for (const dir of dirs.filter(path.isAbsolute)) {
    const file = path.join(dir,name)
    try {
      fs.accessSync(file, fs.constants.X_OK)
      // Windows App Execution Aliases are reparse points. stat() can fail with EACCES.
      if (WIN && name==='wt.exe' && path.basename(dir).toLowerCase()==='windowsapps' && fs.lstatSync(file).isSymbolicLink()) return file
      if (fs.statSync(file).isFile()) return file
    } catch {}
  }
  return null
}
const claude = find(WIN ? 'claude.exe' : 'claude') || (WIN && find('claude.cmd'))
const wt = WIN && find('wt.exe')
module.exports = {HOME,WIN,CLAUDE,DATA,CACHE_DIR,SETTINGS,CONFIG_FILE,THEME_FILE,THEME_SLUG,FRAGMENT_FILE,outputs,
  guard,read,writeAtomic,backup,transaction,locked,object,applyFiles,settingsChange,restore,restoreFields,releaseTheme,find,claude,wt,json,ledger}
