'use strict'
// The managed engine: a verified copy of the release in <Claude config>/appearance-manager-data/app.
// Claude Code runs its statusline.js; the previous build is kept beside it for rollback.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {DATA,WIN,guard,read,json} = require('./storage')

const baseFiles = ['server.js','statusline.js','permission.js','presets.js','storage.js','setup.js','platform.js','engine.js',
  'runtime.js','connection.js','update.js','package.json','icon.ico','public/icon.png','public/app.js','public/manage.js','public/app.css',
  'public/index.html','LICENSE','start.cmd','start.sh']
const nativeFiles = ['Claude Code Appearance Manager.exe','Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','WebView2-LICENSE.txt','WebView2-NOTICE.txt'].map(name=>'native/'+name)
const files = WIN ? [...baseFiles,...nativeFiles] : baseFiles
const APP = path.join(DATA,'app')
const PREVIOUS = path.join(DATA,'previous')
const RENDERER = path.join(APP,'statusline.js')
const PERMISSION = path.join(APP,'permission.js')

function manifest(dir, inventory=files) {
  return Object.fromEntries(inventory.map(f=>[f,createHash('sha256').update(fs.readFileSync(guard(path.join(dir,f)))).digest('hex')]))
}
// Older engines (1.0.x) carry a shorter inventory: verify them against their own recorded manifest.
function inventoryOf(dir) {
  let recorded = null
  try { recorded = JSON.parse(read(path.join(dir,'.managed')) || 'null') } catch { recorded = null }
  if (!recorded || typeof recorded !== 'object' || Array.isArray(recorded)) throw Error('Unrecognized or modified installation. Preserve it for manual review.')
  const names = Object.keys(recorded)
  const known = new Set([...baseFiles,...nativeFiles,'server.js'])
  if (!names.length || names.some(n=>!known.has(n) || n.includes('..'))) throw Error('Unrecognized or modified installation. Preserve it for manual review.')
  return names
}
function check(dir) {
  const inventory = inventoryOf(dir)
  if (read(path.join(dir,'.managed')) !== json(manifest(dir,inventory))) throw Error('Unrecognized or modified installation. Preserve it for manual review.')
  const dirs = new Set(inventory.map(f=>path.posix.dirname(f)).filter(d=>d!=='.'))
  for (const name of fs.readdirSync(dir,{recursive:true})) {
    const rel = name.replaceAll('\\','/')
    if (![...inventory,'.managed',...dirs].includes(rel)) throw Error('Unexpected installation file: '+name)
  }
  return inventory
}
function state(dir = APP) {
  if (!fs.existsSync(guard(dir))) return {state:'missing', version:null}
  let version = null
  try { version = JSON.parse(read(path.join(dir,'package.json'))).version } catch { /* reported below */ }
  try { check(dir); return {state:'ok', version} }
  catch (e) { return {state:'modified', version, message:e.message} }
}
module.exports = {baseFiles,nativeFiles,files,APP,PREVIOUS,RENDERER,PERMISSION,manifest,check,state}
