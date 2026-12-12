#!/usr/bin/env node
// Claude Code status line v4 — configurable (Claude Code Appearance Manager), Codex-inspired by default.
//
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const { CONFIG_FILE, CACHE_DIR, SETTINGS, read, writeAtomic } = require('./storage')
const GIT_TTL_MS = 5000

// ───────────────────────────── defaults (Codex preset) ─────────────────────────────
const DEFAULT_CONFIG = {
  version: 1,
  name: 'Codex',
  statusline: {
    // "Codex Wide" (default): one information row, the meters side by side, ~5 lines in all.
    // `│` is a major separator: when the terminal is too narrow the row wraps there instead of losing items.
    rows: [
      { id: 'main', kind: 'inline', sep: '·', gap: 2, majorGap: 3, divider: true, items: [
        { id: 'model' }, { id: 'effort' }, { id: 'thinking' }, { id: 'fast' }, { id: 'permission', sepAfter: '│' },
        { id: 'project', sepAfter: '/' }, { id: 'session' }, { id: 'version', sepAfter: '│' },
        { id: 'tokens', sepAfter: '│' }, { id: 'cost', sepAfter: '│' }, { id: 'duration', sepAfter: '│' }, { id: 'warnings' },
      ] },
      { id: 'meters', kind: 'meters', layout: 'columns', divider: false, items: [{ id: 'context' }, { id: 'five_hour' }, { id: 'weekly' }, { id: 'spend' }] },
    ],
    rules: { top: true, bottom: true, char: '─' },
    layout: { align: 'left', gap: 2, margin: 4, maxWidth: 0, labelsBold: true, valuesBold: true, icons: true },
    meters: { labelGap: 3, columnGap: 3, showBar: true, showUsed: true, showLeft: true, showDetail: true, showRemaining: true, showCountdown: true },
    bar: { style: 'segments', width: 16, thresholds: [50, 75, 90], colors: ['#b3ed35', '#f6c65e', '#ff9e40', '#ff5f7e'], track: '#30323b' },
    clock: { timeZone: 'system', hour12: 'auto' },
    warnAt: 80,
    colorMode: 'truecolor', // truecolor | 256
    glyphs: 'unicode', // unicode | ascii
    colors: {
      model: '#b3ed35', effort: '#bfa3ff', thinking_on: '#ee76d6', thinking_off: '#868a96', permission: '#f6c65e', fast: '#f6c65e',
      project: '#56d6ee', cwd: '#f6c65e', session: '#dadade', version: '#868a96', agent: '#bfa3ff', worktree: '#56d6ee',
      style: '#7aa2ff', vim: '#b3ed35', pr: '#7aa2ff',
      git_branch: '#bfa3ff', git_clean: '#b3ed35', git_dirty: '#ff9e40', lines_added: '#b3ed35', lines_removed: '#ff5f7e',
      label_context: '#bfa3ff', label_five_hour: '#56d6ee', label_weekly: '#ee76d6', label_spend: '#f6c65e',
      label_tokens: '#56d6ee', label_cost: '#f6c65e', label_time: '#bfa3ff', label_api: '#7aa2ff', label_cache: '#56d6ee',
      value: '#dadade', value_strong: '#dadade', dim: '#868a96', separator: '#868a96', rule: '#343641',
      warning: '#f6c65e', warning_text: '#ff9e40',
    },
  },
}

/** inline components: label shown in the Manager, priority (lower = kept longer when narrow), default colour key */
const COMPONENTS = {
  model: { name: 'Model', prio: 1, group: 'Identity' },
  effort: { name: 'Reasoning effort', prio: 3, group: 'Identity' },
  thinking: { name: 'Thinking mode', prio: 4, group: 'Identity' },
  permission: { name: 'Permission mode', prio: 2, group: 'Identity' },
  fast: { name: 'Fast mode (when on)', prio: 9, group: 'Identity' },
  project: { name: 'Project', prio: 5, group: 'Place' },
  cwd: { name: 'Sub-directory', prio: 14, group: 'Place' },
  session: { name: 'Session name', prio: 10, group: 'Place' },
  version: { name: 'Claude Code version', prio: 13, group: 'Place' },
  agent: { name: 'Agent (when set)', prio: 11, group: 'Place' },
  worktree: { name: 'Worktree (when set)', prio: 12, group: 'Place' },
  style: { name: 'Output style (non-default)', prio: 15, group: 'Place' },
  vim: { name: 'Vim mode (when on)', prio: 16, group: 'Place' },
  pr: { name: 'Pull request (when open)', prio: 12, group: 'Activity' },
  tokens: { name: 'Session tokens in / out', prio: 7, group: 'Activity' },
  cost: { name: 'Session cost', prio: 6, group: 'Activity' },
  duration: { name: 'Session duration', prio: 8, group: 'Activity' },
  api_time: { name: 'API time', prio: 15, group: 'Activity' },
  cache: { name: 'Prompt cache hit rate', prio: 15, group: 'Activity' },
  warnings: { name: 'Warnings', prio: 6, group: 'Activity' },
  git: { name: 'Git branch and changes', prio: 12, group: 'Activity' },
  lines: { name: 'Lines added / removed', prio: 14, group: 'Activity' },
}
const METERS = {
  context: { name: 'Context window', label: 'Context' },
  five_hour: { name: '5-hour limit', label: '5h limit' },
  weekly: { name: 'Weekly limit', label: 'Weekly' },
  spend: { name: 'Spend limit (when set)', label: 'Spend' },
}
const BAR_STYLES = {
  segments: { name: 'Segments', full: '▮', empty: '▮' },
  block: { name: 'Solid blocks', full: '█', empty: '█' },
  smooth: { name: 'Smooth (eighths)', full: '█', empty: '█', smooth: true },
  shade: { name: 'Blocks + shade', full: '█', empty: '░' },
  line: { name: 'Thin line', full: '━', empty: '━' },
  pill: { name: 'Pills', full: '▰', empty: '▱' },
  dots: { name: 'Dots', full: '●', empty: '○' },
  ascii: { name: 'ASCII', full: '#', empty: '-', brackets: true },
}

// ───────────────────────────── config ─────────────────────────────
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
const HEX = /^#[0-9a-fA-F]{6}$/
const validHex = v => typeof v === 'string' && HEX.test(v)
const pick = (v, ok, dflt) => (ok(v) ? v : dflt)
const intIn = (lo, hi) => (v) => Number.isInteger(v) && v >= lo && v <= hi
const oneOf = (...xs) => (v) => xs.includes(v)
const bool = (v) => typeof v === 'boolean'
const shortStr = (n) => (v) => typeof v === 'string' && v.length <= n && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(v)

/** deep-validated config: every value is checked, anything unknown or invalid falls back to the default */
function normalizeConfig(raw) {
  const D = DEFAULT_CONFIG.statusline
  const src = isObj(raw) && isObj(raw.statusline) ? raw.statusline : {}
  const s = {}
  const known = new Set([...Object.keys(COMPONENTS), ...Object.keys(METERS)])
  const seen = new Set()
  const rows = Array.isArray(src.rows) ? src.rows : D.rows
  s.rows = []
  for (const r of rows.slice(0, 12)) {
    if (!isObj(r)) continue
    const kind = r.kind === 'meters' ? 'meters' : 'inline'
    const pool = kind === 'meters' ? METERS : COMPONENTS
    const items = []
    for (const it of Array.isArray(r.items) ? r.items : []) {
      if (!isObj(it) || typeof it.id !== 'string' || !Object.hasOwn(pool,it.id) || seen.has(it.id)) continue
      seen.add(it.id)
      const o = { id: it.id }
      if (it.on === false) o.on = false
      if (shortStr(3)(it.sepAfter)) o.sepAfter = it.sepAfter
      if (shortStr(24)(it.label) && it.label.trim()) o.label = it.label
      items.push(o)
    }
    const row = {
      id: shortStr(40)(r.id) && r.id ? r.id : `row${s.rows.length + 1}`,
      kind,
      divider: r.divider === true,
      items,
    }
    if (kind === 'inline') {
      row.sep = pick(r.sep, shortStr(3), '·')
      if (intIn(0, 8)(r.gap)) row.gap = r.gap
      if (intIn(0, 8)(r.majorGap)) row.majorGap = r.majorGap
    } else row.layout = r.layout === 'stacked' ? 'stacked' : 'columns'
    s.rows.push(row)
  }
  void known
  const L = isObj(src.layout) ? src.layout : {}
  s.layout = {
    align: pick(L.align, oneOf('left', 'center', 'right'), D.layout.align),
    gap: pick(L.gap, intIn(0, 8), D.layout.gap),
    margin: pick(L.margin, intIn(0, 20), D.layout.margin),
    maxWidth: pick(L.maxWidth, intIn(0, 400), D.layout.maxWidth),
    labelsBold: pick(L.labelsBold, bool, D.layout.labelsBold),
    valuesBold: pick(L.valuesBold, bool, D.layout.valuesBold),
    icons: pick(L.icons, bool, D.layout.icons),
  }
  const R = isObj(src.rules) ? src.rules : {}
  s.rules = { top: pick(R.top, bool, D.rules.top), bottom: pick(R.bottom, bool, D.rules.bottom), char: pick(R.char, (v) => shortStr(1)(v) && v.length === 1, D.rules.char) }
  const M = isObj(src.meters) ? src.meters : {}
  s.meters = {}
  for (const k of Object.keys(D.meters)) s.meters[k] = typeof D.meters[k] === 'boolean' ? pick(M[k], bool, D.meters[k]) : pick(M[k], intIn(1, 8), D.meters[k])
  const B = isObj(src.bar) ? src.bar : {}
  const th = Array.isArray(B.thresholds) && B.thresholds.length === 3 && B.thresholds.every(intIn(1, 100)) && B.thresholds[0] <= B.thresholds[1] && B.thresholds[1] <= B.thresholds[2] ? B.thresholds.slice() : D.bar.thresholds.slice()
  const bc = Array.isArray(B.colors) && B.colors.length === 4 && B.colors.every((c) => validHex(c)) ? B.colors.slice() : D.bar.colors.slice()
  s.bar = { style: pick(B.style, (v) => typeof v === 'string' && Object.hasOwn(BAR_STYLES,v), D.bar.style), width: pick(B.width, intIn(4, 40), D.bar.width), thresholds: th, colors: bc, track: pick(B.track, (v) => validHex(v), D.bar.track) }
  const K = isObj(src.clock) ? src.clock : {}
  let tz = D.clock.timeZone
  if (K.timeZone === 'system') tz = 'system'
  else if (shortStr(64)(K.timeZone)) { try { new Intl.DateTimeFormat('en', { timeZone: K.timeZone }); tz = K.timeZone } catch { /* invalid zone */ } }
  s.clock = { timeZone: tz, hour12: pick(K.hour12, oneOf('auto', '12', '24'), D.clock.hour12) }
  s.warnAt = pick(src.warnAt, intIn(1, 100), D.warnAt)
  s.colorMode = pick(src.colorMode, oneOf('truecolor', '256'), D.colorMode)
  s.glyphs = pick(src.glyphs, oneOf('unicode', 'ascii'), D.glyphs)
  const C = isObj(src.colors) ? src.colors : {}
  s.colors = {}
  for (const k of Object.keys(D.colors)) s.colors[k] = pick(C[k], (v) => validHex(v), D.colors[k])
  return { version: 1, name: isObj(raw) && shortStr(60)(raw.name) ? raw.name : DEFAULT_CONFIG.name, statusline: s }
}

function loadConfig() {
  try { return normalizeConfig(JSON.parse(read(CONFIG_FILE))) } catch (e) {
    const cfg = normalizeConfig(DEFAULT_CONFIG)
    if (e && e.code !== 'ENOENT') cfg.invalid = true // a genuine warning: the saved appearance could not be read
    return cfg
  }
}

// ───────────────────────────── colour and glyph helpers ─────────────────────────────
const RESET = '\x1b[0m'
const BOLD = '\x1b[1m'
function to256(r, g, b) {
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40))
  const cube = [0, 95, 135, 175, 215, 255]
  const ci = 16 + 36 * q(r) + 6 * q(g) + q(b)
  const dc = (cube[q(r)] - r) ** 2 + (cube[q(g)] - g) ** 2 + (cube[q(b)] - b) ** 2
  const avg = Math.round((r + g + b) / 3), gi = avg > 238 ? 23 : Math.max(0, Math.round((avg - 8) / 10)), gv = 8 + gi * 10
  const dg = (gv - r) ** 2 + (gv - g) ** 2 + (gv - b) ** 2
  return dg < dc ? 232 + gi : ci
}
function makePainter(s) {
  const cache = {}
  const code = (hex, bg) => {
    const k = (bg ? 'b' : 'f') + hex
    if (cache[k]) return cache[k]
    const v = parseInt(hex.slice(1), 16), r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255
    const n = bg ? 48 : 38
    return (cache[k] = s.colorMode === '256' ? `\x1b[${n};5;${to256(r, g, b)}m` : `\x1b[${n};2;${r};${g};${b}m`)
  }
  const fg = (hex) => code(hex, false)
  const clean = text => String(text).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'')
  const paint = (hex, text, bold) => `${bold ? BOLD : ''}${fg(hex)}${clean(text)}${RESET}`
  return { fg, bg: (hex) => code(hex, true), paint, c: s.colors }
}
const GLYPHS = {
  unicode: { diamond: '◆ ', bolt: '⚡ ', warn: '⚠', ell: '…', dash: '—', up: '↑', down: '↓', ok: '✓', dirty: '●' },
  ascii: { diamond: '* ', bolt: '', warn: '!', ell: '...', dash: '-', up: '+', down: '-', ok: 'ok', dirty: '*' },
}
const ASCII_SEP = { '·': '-', '│': '|', '─': '-', '━': '-', '•': '-' }

// ───────────────────────────── text helpers ─────────────────────────────
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const clamp = (v) => Math.max(0, Math.min(100, v))
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** 950 · 9.5K · 128K · 2.5M */
function compact(n) {
  if (n === null) return null
  const abs = Math.abs(n)
  const fmt = (v, u) => `${v < 10 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString()}${u}`
  if (abs >= 1e9) return fmt(n / 1e9, 'B')
  if (abs >= 1e6) return fmt(n / 1e6, 'M')
  if (abs >= 1e3) return fmt(n / 1e3, 'K')
  return String(Math.round(n))
}
/** 13h 05m · 4d 01h · 12m · 40s */
function duration(ms, tight) {
  if (ms === null || ms < 0) return null
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  const sp = tight ? '' : ' '
  if (d > 0) return `${d}d${sp}${String(h).padStart(2, '0')}h`
  if (h > 0) return `${h}h${sp}${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m`
  return `${s}s`
}

function readJson(file) { try { return JSON.parse(read(file)) } catch { return null } }
function writeJson(file, data) {
  try { writeAtomic(file, JSON.stringify(data)) } catch { /* optional cache */ }
}
const keyOf = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16)

const ANSI_RE = /\x1b\[[0-9;]*m/g
function cpWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0
  if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x483 && cp <= 0x489) || (cp >= 0x591 && cp <= 0x5c7) ||
      (cp >= 0x610 && cp <= 0x61a) || (cp >= 0x64b && cp <= 0x65f) || cp === 0x670 || (cp >= 0x6d6 && cp <= 0x6ed) ||
      (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x2028 && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2069) ||
      (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0xe0000 && cp <= 0xe0fff)) return 0
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f680 && cp <= 0x1f6ff) ||
      (cp >= 0x1f900 && cp <= 0x1f9ff) || (cp >= 0x20000 && cp <= 0x3fffd) || cp === 0x26a1) return 2
  return 1
}
function width(s) { let w = 0; for (const ch of s.replace(ANSI_RE, '')) w += cpWidth(ch.codePointAt(0)); return w }
function truncate(s, max, ell = '…') {
  if (width(s) <= max) return s
  const room = Math.max(0, max - width(ell))
  let out = '', w = 0, i = 0
  while (i < s.length) {
    if (s[i] === '\x1b') { const m = /^\x1b\[[0-9;]*m/.exec(s.slice(i)); if (m) { out += m[0]; i += m[0].length; continue } }
    const ch = String.fromCodePoint(s.codePointAt(i))
    const cw = cpWidth(ch.codePointAt(0))
    if (w + cw > room) break
    out += ch; w += cw; i += ch.length
  }
  return `${out}${RESET}${ell}`
}

// ───────────────────────────── local data sources ─────────────────────────────
function hour12(mode) {
  if (mode === '12') return true
  if (mode === '24') return false
  const s = readJson(SETTINGS)
  return !!(s && s.timeFormat === '12-hour')
}
function resetInfo(epochSec, h12, tz, tight) {
  if (epochSec === null || Math.abs(epochSec) > 8.64e12) return null
  const zone = tz === 'system' ? undefined : tz
  const at = new Date(epochSec * 1000), now = new Date()
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hourCycle: h12 ? "h12" : "h23" }).formatToParts(at)
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || ''
  const hh = get('hour'), mm = get('minute'), ap = get('dayPeriod').toUpperCase()
  const time = h12 ? `${hh}:${mm} ${ap}` : `${hh.padStart(2, '0')}:${mm}`
  const timeShort = h12 ? `${hh}${mm === '00' ? '' : `:${mm}`}${ap}` : `${hh.padStart(2, '0')}:${mm}`
  const fmt = (d, o) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...o }).format(d)
  const ms = at - now
  const sameDay = fmt(at, { dateStyle: 'short' }) === fmt(now, { dateStyle: 'short' })
  const day = sameDay ? '' : ms < 6 * 86400e3 ? fmt(at, { weekday: 'short' }) : fmt(at, { day: 'numeric', month: 'short' })
  return { when: day ? `${day} ${time}` : time, short: day ? `${day} ${timeShort}` : timeShort, left: ms > 0 ? duration(ms, tight) : null }
}
function gitInfo(dir) {
  if (!dir) return null
  const cacheFile = path.join(CACHE_DIR, `git-${keyOf(dir)}.json`)
  const cached = readJson(cacheFile)
  if (cached && Date.now() - cached.t < GIT_TTL_MS) return cached.v
  let v = null
  try {
    const out = execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', dir, 'status', '--porcelain=v1', '-b', '--untracked-files=normal'], {
      cwd: __dirname, encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    })
    const lines = out.split('\n').filter(Boolean)
    const head = lines[0] && lines[0].startsWith('## ') ? lines.shift().slice(3) : ''
    let branch = head.split('...')[0].replace(/^No commits yet on /, '')
    if (/^HEAD \(no branch\)/.test(head)) branch = 'detached HEAD'
    const ahead = /ahead (\d+)/.exec(head), behind = /behind (\d+)/.exec(head)
    let conflicts = 0
    for (const l of lines) if (l[0] === 'U' || l[1] === 'U' || l.startsWith('AA') || l.startsWith('DD')) conflicts++
    v = { branch, dirty: lines.length, conflicts, ahead: ahead ? +ahead[1] : 0, behind: behind ? +behind[1] : 0 }
  } catch { v = null }
  writeJson(cacheFile, { t: Date.now(), v })
  return v
}
/** session totals from the transcript; one API message spans several lines with the same id → counted once */
function sessionTokens(transcript) {
  if (!transcript) return null
  let stat
  try { stat = fs.statSync(transcript) } catch { return null }
  if (!stat.isFile()) return null
  const cacheFile = path.join(CACHE_DIR, `tok-${keyOf(transcript)}.json`)
  let st = readJson(cacheFile)
  if (!st || st.identity !== stat.ino || st.offset > stat.size || st.offset === stat.size && st.modified !== stat.mtimeMs) st = { identity: stat.ino, offset: 0, input: 0, output: 0, recent: {} }
  while (stat.size > st.offset) {
    let fd
    try {
      fd = fs.openSync(transcript, 'r')
      const buf = Buffer.alloc(Math.min(8 << 20, stat.size - st.offset))
      fs.readSync(fd, buf, 0, buf.length, st.offset)
      const lastNl = buf.lastIndexOf(0x0a)
      if (lastNl < 0) { if (buf.length === 8 << 20) return null; break }
      {
        for (const line of buf.subarray(0, lastNl).toString('utf8').split('\n')) {
          if (!line.includes('"usage"')) continue
          let o
          try { o = JSON.parse(line) } catch { continue }
          const m = o && o.type === 'assistant' && o.message
          const u = m && m.usage
          if (!u) continue
          const inp = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
          const out = u.output_tokens || 0
          const id = m.id || o.uuid
          if (![inp,out].every(Number.isFinite)) continue
          const prev = id && Object.hasOwn(st.recent,id) && st.recent[id]
          if (prev) { st.input -= prev[0]; st.output -= prev[1] }
          st.input += inp; st.output += out
          if (typeof id === 'string' && id !== '__proto__') st.recent[id] = [inp, out]
        }
        st.offset += lastNl + 1
        const ids = Object.keys(st.recent)
        if (ids.length > 64) for (const k of ids.slice(0, ids.length - 64)) delete st.recent[k]
        st.modified = stat.mtimeMs
        writeJson(cacheFile, st)
      }
    } catch { return null } finally { if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ } }
  }
  return st.offset > 0 ? { input: st.input, output: st.output } : null
}
function permissionMode(sessionId) {
  if (!sessionId || !/^[\w-]{1,80}$/.test(sessionId)) return null
  const r = readJson(path.join(CACHE_DIR, `perm-${sessionId}.json`))
  return r && typeof r.mode === 'string' ? r.mode : null
}

// ───────────────────────────── context: everything derived from the input ─────────────────────────────
const EFFORT = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X-High', max: 'Max' }
const MODE = { default: 'Ask', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto', dontAsk: "Don't ask", bypassPermissions: 'Bypass' }

function buildContext(d, cfg, opts) {
  const s = cfg.statusline
  const visible = new Set()
  for (const r of s.rows) for (const it of r.items) if (it.on !== false) visible.add(it.id)
  const h12 = hour12(s.clock.hour12)
  const ws = d.workspace || {}
  const projectDir = str(ws.project_dir)
  const cwd = str(ws.current_dir) || str(d.cwd)
  let sub = null
  if (cwd && projectDir) {
    const a = cwd.replace(/\\/g, '/').replace(/\/+$/, ''), b = projectDir.replace(/\\/g, '/').replace(/\/+$/, '')
    if (a.toLowerCase().startsWith(`${b.toLowerCase()}/`)) sub = `./${a.slice(b.length + 1)}`
    else if (a.toLowerCase() !== b.toLowerCase()) sub = a
  }
  const cw = d.context_window || {}
  const size = num(cw.context_window_size)
  const cu = cw.current_usage || {}
  const parts = [cu.input_tokens, cu.cache_creation_input_tokens, cu.cache_read_input_tokens].map(num)
  const usedTok = parts.some((v) => v !== null) ? parts.reduce((a, v) => a + (v || 0), 0) : null
  let ctxUsed = num(cw.used_percentage)
  if (ctxUsed === null && num(cw.remaining_percentage) !== null) ctxUsed = 100 - num(cw.remaining_percentage)
  const rl = d.rate_limits || {}
  const limit = (key) => {
    const w = rl[key], u = num(w && w.used_percentage)
    return u === null ? null : { used: clamp(u), resetsAt: num(w.resets_at), raw: w }
  }
  const sessionId = str(d.session_id)
  if (ctxUsed !== null) ctxUsed = clamp(ctxUsed)
  const cost = d.cost || {}
  const ctx = {
    d, cfg, s, h12, tz: s.clock.timeZone,
    model: str(d.model && d.model.display_name) || str(d.model && d.model.id),
    effort: str(d.effort && d.effort.level),
    thinking: d.thinking && typeof d.thinking.enabled === 'boolean' ? d.thinking.enabled : null,
    fast: d.fast_mode === true,
    mode: opts && 'permissionMode' in opts ? opts.permissionMode : str(d.permission_mode) || permissionMode(sessionId),
    project: projectDir ? path.basename(projectDir.replace(/[\\/]+$/, '')) : cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) : null,
    sub, sessionId,
    session: str(d.session_name),
    version: str(d.version),
    agent: str(d.agent && d.agent.name),
    worktree: str(d.worktree && d.worktree.name),
    style: str(d.output_style && d.output_style.name),
    vim: str(d.vim && d.vim.mode),
    pr: d.pr && num(d.pr.number) !== null ? d.pr : null,
    size, usedTok, ctxUsed,
    five: limit('five_hour'), week: limit('seven_day'), spend: limit('spend_limit'),
    tok: visible.has('tokens') ? (opts?.preview ? d.totals : sessionTokens(str(d.transcript_path))) : null,
    usd: num(cost.total_cost_usd), durMs: num(cost.total_duration_ms), apiMs: num(cost.total_api_duration_ms),
    added: num(cost.total_lines_added), removed: num(cost.total_lines_removed),
    cache: d.prompt_cache && typeof d.prompt_cache === 'object' ? d.prompt_cache : null,
    git: visible.has('git') ? (opts?.preview ? d.git : gitInfo(cwd)) : null,
  }
  const w = []
  const at = s.warnAt
  if (ctx.ctxUsed !== null && Math.round(ctx.ctxUsed) >= at) w.push(`context ${Math.round(ctx.ctxUsed)}%`)
  if (ctx.five && Math.round(ctx.five.used) >= at) w.push(`5h ${Math.round(ctx.five.used)}%`)
  if (ctx.week && Math.round(ctx.week.used) >= at) w.push(`weekly ${Math.round(ctx.week.used)}%`)
  if (ctx.spend && Math.round(ctx.spend.used) >= at) w.push(`spend ${Math.round(ctx.spend.used)}%`)
  if (ctx.cache && ctx.cache.caching_observed === true && ctx.cache.warm === false) w.push('cache cold')
  if (ctx.mode === 'bypassPermissions') w.push('bypass on')
  if (ctx.git && ctx.git.conflicts) w.push(`${ctx.git.conflicts} conflict${ctx.git.conflicts === 1 ? '' : 's'}`)
  if (ctx.git && ctx.git.behind) w.push(`behind ${ctx.git.behind}`)
  if (cfg.invalid) w.push('appearance config unreadable')
  ctx.warnings = w
  return ctx
}

// ───────────────────────────── inline components ─────────────────────────────
// render(ctx, P, G, item, level) → coloured text or null (no data). level 0 = full, 1 = compact.
function labelled(P, s, labelKey, label, value, lvl) {
  if (value === null || value === undefined) return null
  if (lvl > 0 || !label) return value
  return `${P.paint(P.c[labelKey], label, s.layout.labelsBold)}  ${value}`
}
const RENDER = {
  model: (x, P, G) => (x.model ? P.paint(P.c.model, (x.s.layout.icons ? G.diamond : '') + x.model, x.s.layout.valuesBold) : null),
  effort: (x, P, G, it, l) => (x.effort ? P.paint(P.c.effort, (l === 0 && it.label ? `${it.label} ` : '') + (EFFORT[x.effort] || cap(x.effort)), x.s.layout.valuesBold) : null),
  thinking: (x, P, G, it, l) => (x.thinking === null ? null : x.thinking
    ? P.paint(P.c.thinking_on, l === 0 ? 'Thinking ON' : 'Think', x.s.layout.valuesBold)
    : P.paint(P.c.thinking_off, l === 0 ? 'Thinking OFF' : 'No think', false)),
  permission: (x, P) => {
    if (!x.mode) return null
    const bad = x.mode === 'bypassPermissions'
    return P.paint(bad ? P.c.warning_text : P.c.permission, MODE[x.mode] || x.mode, x.s.layout.valuesBold)
  },
  fast: (x, P, G) => (x.fast ? P.paint(P.c.fast, `${G.bolt}Fast`, x.s.layout.valuesBold) : null),
  project: (x, P) => (x.project ? P.paint(P.c.project, x.project, x.s.layout.valuesBold) : null),
  cwd: (x, P) => (x.sub ? P.paint(P.c.cwd, x.sub.length > 48 ? `…${x.sub.slice(-47)}` : x.sub) : null),
  session: (x, P, G, it, l) => (x.session ? P.paint(P.c.session, truncate(x.session, l === 0 ? 44 : 24, G.ell))
    : x.sessionId ? P.paint(P.c.dim, x.sessionId.slice(0, 8)) : null),
  version: (x, P) => (x.version ? P.paint(P.c.version, `v${x.version}`) : null),
  agent: (x, P, G, it, l) => (x.agent ? labelled(P, x.s, 'dim', it.label || 'Agent', P.paint(P.c.agent, x.agent), l) : null),
  worktree: (x, P, G, it, l) => (x.worktree ? labelled(P, x.s, 'dim', it.label || 'Worktree', P.paint(P.c.worktree, x.worktree), l) : null),
  style: (x, P, G, it, l) => (x.style && x.style !== 'default' ? labelled(P, x.s, 'dim', it.label || 'Style', P.paint(P.c.style, x.style), l) : null),
  vim: (x, P) => (x.vim ? P.paint(P.c.vim, x.vim, true) : null),
  pr: (x, P, G, it, l) => (x.pr ? labelled(P, x.s, 'pr', it.label || 'PR', P.paint(P.c.value, `#${x.pr.number}`) + (str(x.pr.review_state) && l === 0 ? P.paint(P.c.dim, ` ${x.pr.review_state.replace(/_/g, ' ')}`) : ''), l) : null),
  tokens: (x, P, G, it, l) => (x.tok ? labelled(P, x.s, 'label_tokens', it.label || 'Tokens',
    P.paint(P.c.value, `${compact(x.tok.input)} in`) + P.paint(P.c.dim, ' / ') + P.paint(P.c.value, `${compact(x.tok.output)} out`), l) : null),
  cost: (x, P, G, it, l) => (x.usd !== null ? labelled(P, x.s, 'label_cost', it.label || 'Cost', P.paint(P.c.value, `$${x.usd < 100 ? x.usd.toFixed(2) : x.usd.toFixed(0)}`), l) : null),
  duration: (x, P, G, it, l) => (x.durMs !== null ? labelled(P, x.s, 'label_time', it.label || 'Time', P.paint(P.c.value, duration(x.durMs, l > 0)), l) : null),
  api_time: (x, P, G, it, l) => (x.apiMs !== null ? labelled(P, x.s, 'label_api', it.label || 'API', P.paint(P.c.value, duration(x.apiMs, l > 0)), l) : null),
  cache: (x, P, G, it, l) => (x.cache && num(x.cache.hit_ratio) !== null ? labelled(P, x.s, 'label_cache', it.label || 'Cache', P.paint(P.c.value, `${Math.round(x.cache.hit_ratio * 100)}% hit`), l) : null),
  warnings: (x, P, G, it, l) => {
    if (!x.warnings.length) return null
    const head = P.paint(P.c.warning, `${G.warn} ${x.warnings.length}`, true)
    return l === 0 ? `${head} ${P.paint(P.c.warning_text, x.warnings.join(', '))}` : head
  },
  git: (x, P, G, it, l) => {
    if (!x.git || !x.git.branch) return null
    let s = P.paint(P.c.git_branch, truncate(x.git.branch, l === 0 ? 40 : 20, G.ell), x.s.layout.valuesBold)
    s += x.git.dirty ? ` ${P.paint(P.c.git_dirty, `${G.dirty} ${x.git.dirty}`)}` : ` ${P.paint(P.c.git_clean, G.ok)}`
    if (x.git.ahead) s += P.paint(P.c.value, ` ${G.up}${x.git.ahead}`)
    if (x.git.behind) s += P.paint(P.c.warning_text, ` ${G.down}${x.git.behind}`)
    return s
  },
  lines: (x, P) => ((x.added || x.removed) ? `${P.paint(P.c.lines_added, `+${x.added || 0}`)} ${P.paint(P.c.lines_removed, `-${x.removed || 0}`)}` : null),
}

function sepText(P, G, ch, gap, ascii) {
  const c = ascii ? (ASCII_SEP[ch] || ch) : ch
  if (!c) return ' '.repeat(Math.max(1, gap * 2))
  return ' '.repeat(gap) + P.paint(P.c.separator, c) + ' '.repeat(gap)
}
const isMajor = (c) => c === '│' || c === '|' || c === '┃'
/**
 * One inline row → one or more lines. Items are split into groups at major separators (│); the row stays on one line
 * when it fits, otherwise it wraps between groups; only a group wider than the terminal is compacted (short forms,
 * tighter gaps, then lowest-priority items dropped) and, as a last resort, truncated.
 */
function renderInline(row, x, P, G, max) {
  const ascii = x.s.glyphs === 'ascii'
  const built = []
  for (const it of row.items) {
    const sepAfter = it.sepAfter ?? row.sep
    const full = it.on === false || !RENDER[it.id] ? null : RENDER[it.id](x, P, G, it, 0)
    if (!full) {
      // a hidden or empty item must not take its group boundary with it
      if (isMajor(sepAfter) && built.length) built[built.length - 1].sep = sepAfter
      continue
    }
    built.push({ it, prio: COMPONENTS[it.id].prio, full, short: RENDER[it.id](x, P, G, it, 1) || full, sep: sepAfter })
  }
  if (!built.length) return []
  const groups = [[]]
  built.forEach((b, i) => { groups[groups.length - 1].push(b); if (i < built.length - 1 && isMajor(b.sep)) groups.push([]) })
  const majorChar = (grp) => grp[grp.length - 1].sep
  const gap0 = row.gap ?? x.s.layout.gap
  const major0 = row.majorGap ?? Math.max(gap0, 3)
  const joinGroup = (grp, lv) => grp.map((b, i) => (lv.short ? b.short : b.full) + (i < grp.length - 1 ? sepText(P, G, b.sep, lv.g, ascii) : '')).join('')
  const majorSep = (grp, lv) => sepText(P, G, majorChar(grp), lv.mg, ascii)
  const levels = [
    { g: gap0, mg: major0, short: false },
    { g: Math.min(gap0, 2), mg: Math.min(major0, 2), short: false },
    { g: Math.min(gap0, 1), mg: Math.min(major0, 1), short: false },
    { g: Math.min(gap0, 1), mg: Math.min(major0, 1), short: true },
  ]
  const oneLine = (lv) => groups.map((grp, i) => joinGroup(grp, lv) + (i < groups.length - 1 ? majorSep(grp, lv) : '')).join('')
  // 1. everything on one line with full labels, roomy → tight spacing
  for (const lv of levels.slice(0, 3)) { const t = oneLine(lv); if (width(t) <= max) return [t] }
  // 2. wrap between groups, keeping full labels (fewest lines first, then roomier spacing)
  const compactGroup = (grp) => {
    for (const lv of levels) { const t = joinGroup(grp, lv); if (width(t) <= max) return t }
    const list = grp.slice()
    const lv = levels[levels.length - 1]
    while (list.length > 1) {
      let worst = 0
      list.forEach((b, i) => { if (b.prio > list[worst].prio) worst = i })
      list.splice(worst, 1)
      const t = joinGroup(list, lv)
      if (width(t) <= max) return t
    }
    return truncate(joinGroup(list, lv), max, G.ell)
  }
  const wrapAt = (lvs) => {
  let best = null
  for (const lv of lvs) {
    const lines = []
    let cur = null, curGrp = null
    for (const grp of groups) {
      const t = width(joinGroup(grp, lv)) <= max ? joinGroup(grp, lv) : compactGroup(grp)
      if (cur === null) { cur = t; curGrp = grp; continue }
      const cand = cur + majorSep(curGrp, lv) + t
      if (width(cand) <= max) { cur = cand; curGrp = grp } else { lines.push(cur); cur = t; curGrp = grp }
    }
    if (cur !== null) lines.push(cur)
    if (!best || lines.length < best.length) best = lines
  }
  return best
  }
  const wrapped = wrapAt(levels.slice(0, 3))
  if (wrapped.length <= 2 && wrapped.every((l) => width(l) <= max)) return wrapped
  // 3. compact forms on one line, else wrap them
  const short = oneLine(levels[3])
  if (width(short) <= max) return [short]
  const w2 = wrapAt(levels)
  return w2.length <= wrapped.length ? w2 : wrapped
}

// ───────────────────────────── meters ─────────────────────────────
function levelColour(s, used) {
  const [a, b, c] = s.bar.thresholds
  return s.bar.colors[used < a ? 0 : used < b ? 1 : used < c ? 2 : 3]
}
function bar(P, s, used, cells) {
  const st = BAR_STYLES[s.glyphs === 'ascii' ? 'ascii' : s.bar.style]
  const col = used === null ? s.bar.track : levelColour(s, used)
  let out
  if (used === null) out = P.paint(s.bar.track, st.empty.repeat(cells))
  else if (st.smooth) {
    const exact = (clamp(used) / 100) * cells
    let full = Math.floor(exact), frac = Math.round((exact - full) * 8)
    if (frac === 8) { full++; frac = 0 }
    if (used > 0 && full === 0 && frac === 0) frac = 1
    const parts = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
    out = P.paint(col, st.full.repeat(full))
    let rest = cells - full
    if (frac && rest > 0) { out += `${P.bg(s.bar.track)}${P.fg(col)}${parts[frac]}${RESET}`; rest-- }
    out += P.paint(s.bar.track, st.empty.repeat(rest))
  } else {
    let filled = Math.round((clamp(used) / 100) * cells)
    if (used > 0 && filled === 0) filled = 1
    out = P.paint(col, st.full.repeat(filled)) + P.paint(s.bar.track, st.empty.repeat(cells - filled))
  }
  return st.brackets ? `[${out}]` : out
}
function meterData(id, it, x, P, G) {
  const s = x.s, label = it.label || METERS[id].label
  const tight = (t) => t
  if (id === 'context') {
    if (x.ctxUsed === null && x.size === null) return null
    // Claude Code's used_percentage is measured against the limit that triggers auto-compaction, which can be smaller
    // than context_window_size (autoCompactWindow). That limit is derived from the two real values when they disagree.
    const size = x.size !== null ? compact(x.size) : null
    const usedT = x.usedTok !== null ? compact(x.usedTok) : null
    let limit = x.size, approx = false
    if (x.size !== null && x.usedTok !== null && x.ctxUsed !== null && x.ctxUsed >= 5) {
      const eff = (x.usedTok * 100) / x.ctxUsed
      if (Math.abs(eff - x.size) / x.size > 0.03) { limit = eff; approx = true }
    } else if (x.ctxUsed !== null && x.usedTok !== null && x.size !== null && Math.abs(x.usedTok / x.size * 100 - x.ctxUsed) > 2) limit = null // too early to derive
    const rem = limit !== null && x.usedTok !== null ? Math.max(0, limit - x.usedTok) : null
    const lim = limit !== null ? `${approx ? '~' : ''}${compact(limit)}` : null
    const dim = (t) => P.paint(P.c.dim, t)
    let full = ''
    if (usedT && lim) full = `${usedT} / ${lim}` + (s.meters.showRemaining && rem !== null ? `  ·  ~${compact(rem)} left` : '') + (approx && size ? `  ·  ${size} window` : '')
    else if (usedT && size) full = `${usedT}  ·  ${size} window`
    else if (size) full = `of ${size}`
    let medium = ''
    if (usedT && lim) medium = `${usedT} / ${lim}` + (s.meters.showRemaining && rem !== null ? ` · ~${compact(rem)} left` : '')
    else if (usedT && size) medium = `${usedT} · ${size} window`
    const detail = {
      full: full ? dim(full) : '',
      medium: medium ? dim(medium) : full ? dim(full) : '',
      short: usedT && lim ? dim(`${usedT}/${lim}`) : size ? dim(size) : '',
      min: size ? dim(size) : '',
    }
    return { label, labelKey: 'label_context', used: x.ctxUsed, detail }
  }
  const w = id === 'five_hour' ? x.five : id === 'weekly' ? x.week : x.spend
  if (!w) return null
  const r = resetInfo(w.resetsAt, x.h12, x.tz, false)
  const rt = resetInfo(w.resetsAt, x.h12, x.tz, true)
  const dim = (t) => P.paint(P.c.dim, t)
  let money = ''
  if (id === 'spend' && num(w.raw.used_usd) !== null && num(w.raw.limit_usd) !== null) money = `$${num(w.raw.used_usd).toFixed(2)} / $${num(w.raw.limit_usd).toFixed(0)}  ·  `
  const detail = {
    full: r ? dim(`${money}Reset  ${r.when}`) + (s.meters.showCountdown && r.left ? dim(`  (${r.left})`) : '') : money ? dim(money.replace(/ {2}· {2}$/, '')) : '',
    medium: r ? dim(`${money.replace(/ {2}/g, ' ')}Reset ${r.when}`) + (s.meters.showCountdown && r.left ? dim(` (${r.left})`) : '') : '',
    short: rt ? dim(`Reset ${rt.short}`) : '',
    min: rt ? dim(rt.short) : '',
  }
  void tight
  return { label, labelKey: `label_${id}`, used: w.used, detail }
}
function renderMeters(row, x, P, G, max) {
  const s = x.s, M = s.meters
  const ms = []
  for (const it of row.items) {
    if (it.on === false || !METERS[it.id]) continue
    const m = meterData(it.id, it, x, P, G)
    if (m) ms.push(m)
  }
  if (!ms.length) return []
  if (row.layout !== 'stacked') {
    const cols = renderMeterColumns(ms, x, P, G, max)
    if (cols) return cols
  }
  const W = s.bar.width
  const levels = [
    { bar: W, left: M.showLeft, detail: 'full', gl: M.labelGap, gc: M.columnGap },
    { bar: W, left: M.showLeft, detail: 'short', gl: Math.min(M.labelGap, 3), gc: Math.min(M.columnGap, 3) },
    { bar: Math.min(W, 12), left: M.showLeft, detail: 'short', gl: 2, gc: 2 },
    { bar: Math.min(W, 10), left: false, detail: 'min', gl: 2, gc: 2 },
    { bar: Math.min(W, 6), left: false, detail: 'none', gl: 1, gc: 2 },
    { bar: 0, left: false, detail: 'none', gl: 1, gc: 1 },
  ]
  const labelW = Math.max(...ms.map((m) => width(m.label)))
  const usedW = Math.max(...ms.map((m) => (m.used === null ? 1 : `${Math.round(m.used)}%`.length)))
  const leftW = Math.max(...ms.map((m) => (m.used === null ? 1 : `${100 - Math.round(m.used)}%`.length)))
  const build = (lv) => ms.map((m) => {
    const u = m.used === null ? null : Math.round(clamp(m.used))
    let t = P.paint(P.c[m.labelKey], m.label + ' '.repeat(labelW - width(m.label)), s.layout.labelsBold) + ' '.repeat(lv.gl)
    if (M.showBar && lv.bar > 0) t += bar(P, s, u, lv.bar) + '  '
    if (M.showUsed) t += u === null ? P.paint(P.c.dim, G.dash.padStart(usedW) + ' used') : P.paint(levelColour(s, u), `${u}%`.padStart(usedW) + ' used', s.layout.valuesBold)
    if (lv.left) t += ' '.repeat(lv.gc) + (u === null ? P.paint(P.c.dim, G.dash.padStart(leftW) + ' left') : P.paint(P.c.value_strong, `${100 - u}%`.padStart(leftW) + ' left', s.layout.valuesBold))
    if (M.showDetail && lv.detail !== 'none' && m.detail[lv.detail]) t += ' '.repeat(lv.gc + 1) + m.detail[lv.detail]
    return t.replace(/\s+$/, '')
  })
  for (const lv of levels) {
    const lines = build(lv)
    if (lines.every((l) => width(l) <= max)) return lines
  }
  return build(levels[levels.length - 1]).map((l) => truncate(l, max, G.ell))
}

/**
 * Meters side by side:  Context ▮▮▮▮▮▯▯▯  62% used / 38% left   │   5h limit ▮▮▯▯▯  23% used / 77% left   │ …
 *                       246K / ~397K  ·  ~151K left  ·  1M window │   Reset  3:30 PM  (2h 06m)            │ …
 * Returns null when even the tightest level cannot fit, so the caller stacks them instead.
 */
function renderMeterColumns(ms, x, P, G, max) {
  const s = x.s, M = s.meters, W = s.bar.width
  const ascii = s.glyphs === 'ascii'
  const levels = [
    { bar: W, left: M.showLeft, detail: 'full', lg: M.labelGap, bg: 3, cg: M.columnGap },
    { bar: W, left: M.showLeft, detail: 'medium', lg: Math.min(M.labelGap, 2), bg: 2, cg: Math.min(M.columnGap, 2) },
    { bar: Math.min(W, 12), left: M.showLeft, detail: 'medium', lg: 2, bg: 2, cg: 2 },
    { bar: W, left: M.showLeft, detail: 'short', lg: Math.min(M.labelGap, 2), bg: 2, cg: Math.min(M.columnGap, 2) },
    { bar: Math.min(W, 12), left: M.showLeft, detail: 'short', lg: 2, bg: 2, cg: 2 },
    { bar: Math.min(W, 10), left: false, detail: 'short', lg: 1, bg: 2, cg: 1 },
    { bar: Math.min(W, 8), left: false, detail: 'min', lg: 1, bg: 1, cg: 1 },
  ]
  const sepChar = ascii ? '|' : '│'
  for (const lv of levels) {
    const cells = ms.map((m) => {
      const u = m.used === null ? null : Math.round(clamp(m.used))
      let a = P.paint(P.c[m.labelKey], m.label, s.layout.labelsBold) + ' '.repeat(lv.lg)
      if (M.showBar && lv.bar > 0) a += bar(P, s, u, lv.bar) + ' '.repeat(lv.bg)
      if (M.showUsed) a += u === null ? P.paint(P.c.dim, `${G.dash} used`) : P.paint(levelColour(s, u), `${u}% used`, s.layout.valuesBold)
      if (lv.left && u !== null) a += P.paint(P.c.separator, ' / ') + P.paint(P.c.value_strong, `${100 - u}% left`)
      const b = M.showDetail && m.detail[lv.detail] ? m.detail[lv.detail] : ''
      return { a, b, w: Math.max(width(a), width(b)) }
    })
    const sep = ' '.repeat(lv.cg) + P.paint(P.c.separator, sepChar) + ' '.repeat(lv.cg)
    const line = (k) => cells.map((c, i) => (i < cells.length - 1 ? c[k] + ' '.repeat(c.w - width(c[k])) + sep : c[k])).join('').replace(/\s+$/, '')
    const l1 = line('a')
    const hasB = cells.some((c) => c.b)
    const l2 = hasB ? line('b') : null
    if (width(l1) <= max && (!l2 || width(l2) <= max)) return l2 ? [l1, l2] : [l1]
  }
  return null
}

// ───────────────────────────── render ─────────────────────────────
function render(d, cols, cfgIn, opts) {
  const cfg = cfgIn ? normalizeConfig(cfgIn) : loadConfig()
  if (cfgIn && cfgIn.invalid) cfg.invalid = true
  const s = cfg.statusline
  const P = makePainter(s)
  const G = GLYPHS[s.glyphs]
  let max = Math.max(1, Math.min(4096,cols) - s.layout.margin)
  if (s.layout.maxWidth) max = Math.min(max, s.layout.maxWidth)
  const x = buildContext(d || {}, cfg, opts)
  if (opts?.capture && d?.model && d.session_id) {
    const sample = { model:{display_name:x.model}, effort:{level:x.effort}, thinking:{enabled:x.thinking},
      session_name:x.session || x.sessionId?.slice(0,8), version:x.version, permission_mode:x.mode,
      workspace:{project_dir:x.project, current_dir:x.sub?.startsWith('./') ? x.project+'/'+x.sub.slice(2) : x.project},
      git:x.git, totals:x.tok, fast_mode:x.fast, agent:{name:x.agent},worktree:{name:x.worktree},
      output_style:{name:x.style},vim:{mode:x.vim},pr:{number:x.pr?.number,review_state:str(x.pr?.review_state)},
      cost:{total_cost_usd:x.usd,total_duration_ms:x.durMs,total_api_duration_ms:x.apiMs,total_lines_added:x.added,total_lines_removed:x.removed},
      context_window:{context_window_size:x.size,used_percentage:x.ctxUsed,current_usage:{input_tokens:x.usedTok}},
      prompt_cache:{hit_ratio:num(x.cache?.hit_ratio),warm:x.cache?.warm===true,caching_observed:x.cache?.caching_observed===true},
      rate_limits:{},_columns:cols,_at:Date.now() }
    for (const [key,w] of Object.entries({five_hour:x.five,seven_day:x.week,spend_limit:x.spend})) {
      if (w) sample.rate_limits[key]={used_percentage:w.used,resets_at:w.resetsAt,used_usd:num(w.raw.used_usd),limit_usd:num(w.raw.limit_usd)}
    }
    writeJson(path.join(CACHE_DIR,'last-input.json'),sample)
  }
  const ruleChar = s.glyphs === 'ascii' ? (ASCII_SEP[s.rules.char] || s.rules.char) : s.rules.char
  const rule = P.paint(s.colors.rule, ruleChar.repeat(max))
  const blocks = []
  for (const row of s.rows) {
    const lines = row.kind === 'meters' ? renderMeters(row, x, P, G, max) : renderInline(row, x, P, G, max)
    if (lines.length) blocks.push({ lines, divider: row.divider })
  }
  if (!blocks.length) return ''
  const pad = (lines) => {
    if (s.layout.align === 'left') return lines
    const bw = Math.max(...lines.map(width))
    const off = s.layout.align === 'center' ? Math.floor((max - bw) / 2) : max - bw
    return lines.map((l) => ' '.repeat(Math.max(0, off)) + l)
  }
  const out = []
  if (s.rules.top) out.push(rule)
  blocks.forEach((b, i) => {
    out.push(...pad(b.lines))
    if (b.divider && i < blocks.length - 1) out.push(rule)
  })
  if (s.rules.bottom && out[out.length - 1] !== rule) out.push(rule)
  return out.map(line => truncate(line,max,G.ell)).join('\n')
}

module.exports = { render, normalizeConfig, loadConfig, width, DEFAULT_CONFIG, COMPONENTS, METERS, BAR_STYLES, CONFIG_FILE, CACHE_DIR }

if (require.main === module) {
  let raw = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (ch) => { if (raw.length < 1 << 20) raw += ch })
  process.stdin.on('end', () => {
    let d = {}
    try { d = raw.trim() ? JSON.parse(raw) : {} } catch { d = {} }
    const envCols = parseInt(process.env.COLUMNS || '', 10)
    const cols = Number.isFinite(envCols) && envCols > 0 ? envCols : 120
    let text
    try { text = render(d, cols, null, {capture:process.env.CAM_NO_PREVIEW !== '1'}) } catch (e) { text = `\x1b[38;2;255;95;126mstatusline error: ${e && e.message}` }
    process.stdout.write((text || 'Claude Code') + RESET)
  })
}
