'use strict'
/* Claude Code Appearance Manager — UI (no framework, no dependencies). */
const TOKEN = location.hash.slice(1)
history.replaceState(null,'',location.pathname)
const $ = (id) => document.getElementById(id)

// ───────────────────────── API ─────────────────────────
async function api(path, body) {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-cc-token': TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let j
  try { j = await r.json() } catch { throw new Error(`Server error ${r.status}`) }
  if (!r.ok || j.ok === false) throw new Error(j.error || `Request failed (${r.status})`)
  return j
}

// ───────────────────────── state ─────────────────────────
let S = null // server state
let cfg = null // configuration being edited
let appliedJSON = ''
let savedId = null // saved theme currently being edited
let undoStack = [], redoStack = []
let tab = 'overview'
let selChip = null // { row, id }
let previewCols = 120, sample = 'live'
let dragging = null

const clone = (o) => JSON.parse(JSON.stringify(o))
const HEX = /^#[0-9a-fA-F]{6}$/
const getP = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o)
const setP = (o, p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((a, k) => (a[k] ??= {}), o)[last] = v }

let lastKey = '', lastT = 0
/** every edit goes through here: undo snapshot (merged for rapid edits of one control), status, preview, optional re-render */
function change(fn, key, rerender = true) {
  const now = Date.now()
  if (!(key && key === lastKey && now - lastT < 900)) { undoStack.push(JSON.stringify(cfg)); if (undoStack.length > 300) undoStack.shift(); redoStack = [] }
  lastKey = key || ''; lastT = now
  fn(cfg)
  updateStatus(); schedulePreview()
  if (rerender) renderEditor()
}
function loadConfig(c, opts = {}) {
  if (cfg && !opts.noUndo) { undoStack.push(JSON.stringify(cfg)); redoStack = [] }
  cfg = clone(c)
  savedId = opts.savedId ?? null
  selChip = null
  lastKey = ''
  $('themeName').value = cfg.name
  updateStatus(); schedulePreview(); renderEditor()
}

// ───────────────────────── DOM helpers ─────────────────────────
function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v)
    else if (k === 'value') el.value = v
    else if (k === 'checked') el.checked = !!v
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, v)
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)))
  return el
}
const btn = (label, onClick, opts = {}) => h('button', { class: `btn ${opts.cls || ''}`, type: 'button', onclick: onClick, disabled: opts.disabled, title: opts.title }, label)
function toast(msg, kind = '') {
  const t = h('div', { class: `toast ${kind}` }, msg)
  $('toasts').append(t)
  setTimeout(() => t.remove(), kind === 'err' ? 9000 : 5500)
}
function dialog({ title, text, value, input = true, ok = 'OK' }) {
  return new Promise((resolve) => {
    const d = $('dlg')
    $('dlgTitle').textContent = title
    $('dlgText').textContent = text || ''
    $('dlgInput').style.display = input ? '' : 'none'
    $('dlgInput').value = value || ''
    $('dlgOk').textContent = ok
    d.onclose = () => resolve(d.returnValue === 'ok' ? (input ? $('dlgInput').value.trim() : true) : null)
    d.returnValue = ''
    $('dlgCancel').onclick = () => d.close('cancel')
    d.showModal()
    if (input) setTimeout(() => $('dlgInput').select(), 30)
  })
}

// ───────────────────────── controls ─────────────────────────
function toggle(label, path, opts = {}) {
  const input = h('input', { type: 'checkbox', checked: !!getP(cfg, path), onchange: (e) => change((c) => setP(c, path, e.target.checked), null, !!opts.rerender) })
  return h('label', { class: 'check', title: opts.title }, h('span', { class: 'switch' }, input, h('i')), label)
}
function select(label, path, options, opts = {}) {
  const sel = h('select', { onchange: (e) => change((c) => setP(c, path, opts.number ? Number(e.target.value) : e.target.value), null, !!opts.rerender) },
    options.map(([v, t]) => h('option', { value: v, selected: String(getP(cfg, path)) === String(v) }, t)))
  return label ? h('label', { class: 'field' }, h('span', {}, label), sel) : sel
}
function range(label, path, min, max, step = 1, opts = {}) {
  const val = getP(cfg, path)
  const num = h('input', { type: 'number', min, max, step, value: val })
  const r = h('input', { type: 'range', min, max, step, value: val, 'aria-label': label })
  const set = (v) => {
    let n = Number(v)
    if (!Number.isFinite(n)) return
    n = Math.min(max, Math.max(min, n))
    num.value = n; r.value = n
    change((c) => setP(c, path, n), path, !!opts.rerender)
  }
  r.oninput = () => set(r.value)
  num.onchange = () => set(num.value)
  return h('label', { class: 'field' }, h('span', {}, label), h('div', { class: 'range' }, r, num))
}
function textField(label, path, opts = {}) {
  const i = h('input', { type: 'text', value: getP(cfg, path) ?? '', maxlength: opts.max || 64, placeholder: opts.placeholder || '', list: opts.list, spellcheck: 'false',
    oninput: (e) => change((c) => setP(c, path, e.target.value), path, false) })
  return h('label', { class: 'field' }, h('span', {}, label), i)
}
function seg(options, get, set) {
  const wrap = h('div', { class: 'seg', role: 'group' })
  for (const [v, t] of options) wrap.append(h('button', { type: 'button', class: get() === v ? 'on' : '', 'aria-pressed': String(get() === v), onclick: () => set(v) }, t))
  return wrap
}
/** colour picker + HEX box; opts.inherit = { on: bool, toggle(fn), placeholder } for theme tokens */
function colorField(label, sub, get, set, opts = {}) {
  const v = get() || opts.placeholder || '#000000'
  const picker = h('input', { type: 'color', value: v, 'aria-label': `${label} colour` })
  const hex = h('input', { class: 'hex', type: 'text', value: v, maxlength: 7, spellcheck: 'false', 'aria-label': `${label} HEX` })
  const wrap = h('div', { class: `color-field ${opts.inherit && !opts.inherit.on ? 'inherit' : ''}` }, picker, hex, h('div', { class: 'lbl' }, label, sub ? h('small', {}, sub) : null))
  picker.oninput = () => { hex.value = picker.value; hex.classList.remove('bad'); set(picker.value); wrap.classList.remove('inherit'); if (opts.inherit) opts.inherit.box.checked = true }
  hex.oninput = () => {
    let x = hex.value.trim(); if (x && x[0] !== '#') x = `#${x}`
    if (HEX.test(x)) { hex.classList.remove('bad'); picker.value = x.toLowerCase(); set(x.toLowerCase()); wrap.classList.remove('inherit'); if (opts.inherit) opts.inherit.box.checked = true } else hex.classList.add('bad')
  }
  if (opts.inherit) {
    const box = h('input', { type: 'checkbox', checked: opts.inherit.on, title: 'Override the base theme colour' })
    opts.inherit.box = box
    box.onchange = () => { opts.inherit.toggle(box.checked, picker.value); wrap.classList.toggle('inherit', !box.checked) }
    wrap.append(h('label', { class: 'check', title: 'Override' }, h('span', { class: 'switch' }, box, h('i'))))
  } else wrap.append(h('span'))
  return wrap
}
const slColor = (key, label, sub) => colorField(label, sub, () => cfg.statusline.colors[key], (v) => change((c) => { c.statusline.colors[key] = v }, `col.${key}`, false))
const card = (title, hint, ...kids) => h('div', { class: 'card' }, h('h3', {}, title, hint ? h('span', { class: 'hint' }, hint) : null), ...kids)

// ───────────────────────── metadata ─────────────────────────
const CHIP = {
  model: 'Model', effort: 'Effort', thinking: 'Thinking', permission: 'Permissions', fast: 'Fast mode', project: 'Project', cwd: 'Folder',
  session: 'Session', version: 'Version', agent: 'Agent', worktree: 'Worktree', style: 'Output style', vim: 'Vim mode', pr: 'Pull request',
  tokens: 'Tokens', cost: 'Cost', duration: 'Time', api_time: 'API time', cache: 'Cache', warnings: 'Warnings', git: 'Git', lines: 'Lines ±',
  context: 'Context', five_hour: '5h limit', weekly: 'Weekly', spend: 'Spend',
}
const COLOR_OF = {
  model: ['model'], effort: ['effort'], thinking: ['thinking_on', 'thinking_off'], permission: ['permission'], fast: ['fast'], project: ['project'],
  cwd: ['cwd'], session: ['session'], version: ['version'], agent: ['agent'], worktree: ['worktree'], style: ['style'], vim: ['vim'], pr: ['pr'],
  tokens: ['label_tokens'], cost: ['label_cost'], duration: ['label_time'], api_time: ['label_api'], cache: ['label_cache'],
  warnings: ['warning', 'warning_text'], git: ['git_branch', 'git_clean', 'git_dirty'], lines: ['lines_added', 'lines_removed'],
  context: ['label_context'], five_hour: ['label_five_hour'], weekly: ['label_weekly'], spend: ['label_spend'],
}
const LABELLED = new Set(['tokens', 'cost', 'duration', 'api_time', 'cache', 'agent', 'worktree', 'style', 'pr', 'context', 'five_hour', 'weekly', 'spend'])
const COLOR_NAMES = {
  model: 'Model', effort: 'Effort', thinking_on: 'Thinking on', thinking_off: 'Thinking off', permission: 'Permission mode', fast: 'Fast mode',
  project: 'Project', cwd: 'Folder', session: 'Session name', version: 'Version', agent: 'Agent', worktree: 'Worktree', style: 'Output style', vim: 'Vim mode', pr: 'Pull request',
  git_branch: 'Git branch', git_clean: 'Git clean', git_dirty: 'Git changes', lines_added: 'Lines added', lines_removed: 'Lines removed',
  label_context: 'Context label', label_five_hour: '5h limit label', label_weekly: 'Weekly label', label_spend: 'Spend label',
  label_tokens: 'Tokens label', label_cost: 'Cost label', label_time: 'Time label', label_api: 'API time label', label_cache: 'Cache label',
  value: 'Values', value_strong: '“% left” values', dim: 'Details, resets', separator: 'Separators', rule: 'Divider lines', warning: 'Warning badge', warning_text: 'Warning text',
}
const COLOR_GROUPS = [
  ['Identity', ['model', 'effort', 'thinking_on', 'thinking_off', 'permission', 'fast']],
  ['Place', ['project', 'session', 'version', 'cwd', 'agent', 'worktree', 'style', 'vim', 'pr']],
  ['Labels', ['label_context', 'label_five_hour', 'label_weekly', 'label_spend', 'label_tokens', 'label_cost', 'label_time', 'label_api', 'label_cache']],
  ['Values and structure', ['value', 'value_strong', 'dim', 'separator', 'rule']],
  ['Warnings, Git, lines', ['warning', 'warning_text', 'git_branch', 'git_clean', 'git_dirty', 'lines_added', 'lines_removed']],
]
const GLYPHS = { segments: ['▮', '▮'], block: ['█', '█'], smooth: ['█', '█'], shade: ['█', '░'], line: ['━', '━'], pill: ['▰', '▱'], dots: ['●', '○'], ascii: ['#', '-'] }
// approximate Claude Code base colours, used only when a token is not overridden (preview and swatches)
const BASE = {
  dark: { claude: '#d77757', text: '#ffffff', inverseText: '#000000', inactive: '#999999', subtle: '#505050', suggestion: '#b1b9f9', permission: '#b1b9f9', remember: '#b1b9f9', success: '#4eba65', error: '#ff6b80', warning: '#ffc107', merged: '#af87ff', promptBorder: '#888888', planMode: '#48968c', autoAccept: '#af87ff', bashBorder: '#fd5db1', ide: '#4782c8', fastMode: '#ff7814', userMessageBackground: '#373737', bashMessageBackgroundColor: '#413c41', memoryBackgroundColor: '#383c3c', diffAdded: '#225c2b', diffRemoved: '#7a2936', diffAddedWord: '#38a660', diffRemovedWord: '#b3596b', rate_limit_fill: '#b1b9f9', rate_limit_empty: '#505370' },
  light: { claude: '#d77757', text: '#000000', inverseText: '#ffffff', inactive: '#666666', subtle: '#afafaf', suggestion: '#5769f7', permission: '#5769f7', remember: '#5769f7', success: '#2c7a39', error: '#ab2b3f', warning: '#966c1e', merged: '#8700d9', promptBorder: '#999999', planMode: '#006666', autoAccept: '#8700ff', bashBorder: '#ff0087', ide: '#4782c8', fastMode: '#ff6a00', userMessageBackground: '#f0f0f0', bashMessageBackgroundColor: '#faf5fa', memoryBackgroundColor: '#e6f5fa', diffAdded: '#69db7c', diffRemoved: '#ffa8b4', diffAddedWord: '#2f9d44', diffRemovedWord: '#d1454b', rate_limit_fill: '#5769f7', rate_limit_empty: '#c8c8d2' },
}
const baseOf = () => (cfg.theme.base.startsWith('light') ? BASE.light : BASE.dark)
const tok = (k) => cfg.theme.overrides[k] || baseOf()[k] || (cfg.theme.base.startsWith('light') ? '#444444' : '#cccccc')

// ───────────────────────── tabs ─────────────────────────
const TABS = [
  ['overview', 'Overview', '#e7e8ed'],
  ['#', 'Design'],
  ['statusline', 'Status line', '#b3ed35'], ['meters', 'Meters & bars', '#bfa3ff'], ['colors', 'Status colours', '#ee76d6'],
  ['theme', 'Claude Code theme', '#56d6ee'], ['terminal', 'Terminal & font', '#f6c65e'], ['themes', 'Themes & presets', '#ff9e40'],
  ['#', 'Manage'],
  ['connection', 'Connection', '#7fd4a8'], ['backups', 'Backups & recovery', '#a3b6ff'], ['settings', 'Settings', '#c0c4cf'], ['help', 'Help & diagnostics', '#868a96'],
]
function renderTabs() {
  const nav = $('tabs')
  nav.replaceChildren(...TABS.map(([id, name, c]) => id === '#' ? h('div', { class: 'group', role: 'presentation' }, name)
    : h('button', { type: 'button', class: tab === id ? 'active' : '', onclick: () => go(id), 'aria-current': tab === id ? 'page' : null }, h('span', { class: 'dot', style: { background: c }, 'aria-hidden': 'true' }), name,
      id === 'connection' && CONN && !['connected', 'not-connected', 'third-party'].includes(CONN.health) ? h('span', { class: 'nav-alert', title: 'Needs attention' }, '!') : null,
      id === 'settings' && S?.updateAvailable ? h('span', { class: 'nav-alert info', title: 'Update available' }, '•') : null)),
  h('div', { class: 'foot' }, 'Ctrl+Z undo · Ctrl+S save · Ctrl+Enter apply'))
}
function renderEditor() {
  const ed = $('editor')
  const scroll = ed.scrollTop
  const pane = { overview: paneOverview, statusline: paneStatusline, meters: paneMeters, colors: paneColors, theme: paneTheme, terminal: paneTerminal, themes: paneThemes,
    connection: paneConnection, backups: paneBackups, settings: paneSettings, help: paneHelp }[tab] || paneOverview
  ed.replaceChildren(...pane())
  ed.scrollTop = scroll
}

// ───────────────────────── Status line pane ─────────────────────────
function usedIds() { const u = new Set(); for (const r of cfg.statusline.rows) for (const it of r.items) u.add(it.id); return u }
function paneStatusline() {
  const s = cfg.statusline
  const used = usedIds()
  const rows = s.rows.map((r, i) => rowEl(r, i))
  const unusedInline = Object.keys(S.components).filter((id) => !used.has(id))
  const unusedMeters = Object.keys(S.meters).filter((id) => !used.has(id))
  const hasMeterRow = s.rows.some((r) => r.kind === 'meters')
  const palette = h('div', { class: 'chips palette', ondragover: (e) => { if (dragging && dragging.type === 'chip' && dragging.from) e.preventDefault() }, ondrop: (e) => { e.preventDefault(); if (dragging?.type === 'chip' && dragging.from) change((c) => { c.statusline.rows[dragging.from.row].items.splice(dragging.from.idx, 1) }) } },
    [...unusedInline, ...unusedMeters].map((id) => paletteChip(id)),
    unusedInline.length + unusedMeters.length ? null : h('span', { class: 'empty-note' }, 'Every component is placed. Drag a chip here to remove it from the status line.'))
  return [
    h('h2', {}, 'Status line'),
    h('p', { class: 'lead' }, 'Arrange what appears under the prompt. Rows render top to bottom; inside an info row, a “│” separator is a group boundary where the row wraps on narrow terminals.'),
    card('Rows and components', 'drag to reorder · click a chip to edit it', ...rows,
      h('div', { class: 'row-inline' },
        btn('+ Info row', () => s.rows.length >= 12 ? toast('Limit of 12 rows','warn') : change((c) => c.statusline.rows.push({ id: `row${Date.now()}`, kind: 'inline', sep: '·', divider: false, items: [] }))),
        btn('+ Meter row', () => change((c) => c.statusline.rows.push({ id: 'meters', kind: 'meters', layout: 'columns', divider: false, items: [] })), { disabled: hasMeterRow || s.rows.length >= 12, title: hasMeterRow ? 'There is already a meter row' : '' }))),
    card('Available components', 'drag into a row, or click +', palette),
    card('Layout', null,
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('span', {}, 'Alignment'), seg([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], () => s.layout.align, (v) => change((c) => { c.statusline.layout.align = v }))),
        range('Spacing around separators', 'statusline.layout.gap', 0, 6),
        range('Right margin (columns)', 'statusline.layout.margin', 0, 20),
        range('Maximum width (0 = full terminal)', 'statusline.layout.maxWidth', 0, 300, 2)),
      h('div', { class: 'row-inline', style: { marginTop: '12px' } },
        toggle('Bold labels', 'statusline.layout.labelsBold'), toggle('Bold values', 'statusline.layout.valuesBold'), toggle('Icons (◆ ⚡)', 'statusline.layout.icons'))),
    card('Dividers', null,
      h('div', { class: 'row-inline' }, toggle('Line above', 'statusline.rules.top'), toggle('Line below', 'statusline.rules.bottom'),
        h('label', { class: 'field', style: { width: '140px' } }, h('span', {}, 'Line character'), select(null, 'statusline.rules.char', [['─', '─ thin'], ['━', '━ heavy'], ['═', '═ double'], ['┄', '┄ dashed'], ['·', '· dotted'], ['-', '- ASCII']])))),
    card('Clock and compatibility', null,
      h('div', { class: 'grid2' },
        select('Reset times shown in', 'statusline.clock.timeZone', timeZones()),
        select('Clock', 'statusline.clock.hour12', [['auto', 'Follow Claude Code setting'], ['12', '12-hour'], ['24', '24-hour']]),
        select('Colours', 'statusline.colorMode', [['truecolor', '24-bit (Windows Terminal, VS Code)'], ['256', '256 colours (older terminals)']]),
        select('Symbols', 'statusline.glyphs', [['unicode', 'Unicode (▮ │ ◆)'], ['ascii', 'ASCII only']]))),
  ]
}
function timeZones() {
  let zones = []
  try { zones = Intl.supportedValuesOf('timeZone') } catch { zones = ['UTC', 'Africa/Cairo', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai'] }
  const cur = cfg.statusline.clock.timeZone
  if (cur !== 'system' && !zones.includes(cur)) zones.unshift(cur)
  return [['system', `This computer (${Intl.DateTimeFormat().resolvedOptions().timeZone})`], ...zones.map((z) => [z, z.replace(/_/g, ' ')])]
}
function chipColor(id) { return cfg.statusline.colors[COLOR_OF[id][0]] }
function paletteChip(id) {
  const isMeter = !!S.meters[id]
  const el = h('span', { class: 'chip', draggable: 'true', title: (S.components[id] || S.meters[id]).name },
    h('span', { class: 'sw', style: { background: chipColor(id) } }), CHIP[id],
    h('button', { type: 'button', class: 'add', 'aria-label': `Add ${CHIP[id]}`, onclick: () => addComponent(id) }, '+'))
  el.ondragstart = (e) => { dragging = { type: 'chip', id, kind: isMeter ? 'meters' : 'inline', from: null }; e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move' }
  el.ondragend = () => { dragging = null; clearDropMarks() }
  return el
}
function addComponent(id) {
  const isMeter = !!S.meters[id]
  change((c) => {
    let row = [...c.statusline.rows].reverse().find((r) => r.kind === (isMeter ? 'meters' : 'inline'))
    if (!row && c.statusline.rows.length>=12) return toast('Limit of 12 rows','warn')
    if (!row) { row = isMeter ? { id: 'meters', kind: 'meters', layout: 'columns', divider: false, items: [] } : { id: `row${Date.now()}`, kind: 'inline', sep: '·', divider: false, items: [] }; c.statusline.rows.push(row) }
    row.items.push({ id })
  })
}
function clearDropMarks() { document.querySelectorAll('.drop-before,.drop-target').forEach((e) => e.classList.remove('drop-before', 'drop-target')) }
const SEPS = [['·', '·  dot'], ['│', '│  bar (group)'], ['/', '/  slash'], ['•', '•  bullet'], ['|', '|  pipe (group)'], ['–', '–  dash'], ['', 'space only']]
function rowEl(r, ri) {
  const s = cfg.statusline
  const title = r.kind === 'meters' ? 'Meters' : `Info row ${s.rows.slice(0, ri + 1).filter((x) => x.kind === 'inline').length}`
  const head = h('div', { class: 'srow-head' },
    h('span', { class: 'handle', draggable: 'true', title: 'Drag to reorder rows', ondragstart: (e) => { dragging = { type: 'row', from: ri }; e.dataTransfer.setData('text/plain', `row${ri}`) }, ondragend: () => { dragging = null; clearDropMarks() } }, '⋮⋮'),
    h('span', { class: 'title' }, title), h('span', { class: 'kind' }, r.kind === 'meters' ? 'progress bars' : 'text'),
    r.kind === 'inline' ? [
      h('label', { class: 'mini' }, 'Separator', h('select', { onchange: (e) => change((c) => { c.statusline.rows[ri].sep = e.target.value }) }, SEPS.map(([v, t]) => h('option', { value: v, selected: r.sep === v }, t)))),
      h('label', { class: 'mini' }, 'Gap', h('select', { onchange: (e) => change((c) => { const v = e.target.value; if (v === '') delete c.statusline.rows[ri].gap; else c.statusline.rows[ri].gap = +v }) },
        h('option', { value: '', selected: r.gap === undefined }, 'auto'), [0, 1, 2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: r.gap === n }, n)))),
      h('label', { class: 'mini', title: 'Spacing around │ group separators' }, 'Group gap', h('select', { onchange: (e) => change((c) => { const v = e.target.value; if (v === '') delete c.statusline.rows[ri].majorGap; else c.statusline.rows[ri].majorGap = +v }) },
        h('option', { value: '', selected: r.majorGap === undefined }, 'auto'), [0, 1, 2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: r.majorGap === n }, n)))),
    ] : seg([['columns', 'Side by side'], ['stacked', 'Stacked']], () => r.layout || 'columns', (v) => change((c) => { c.statusline.rows[ri].layout = v })),
    h('label', { class: 'mini' }, h('span', { class: 'switch' }, h('input', { type: 'checkbox', checked: r.divider, onchange: (e) => change((c) => { c.statusline.rows[ri].divider = e.target.checked }) }), h('i')), 'Divider below'),
    h('span', { class: 'spacer', style: { flex: 1 } }),
    h('button', { class: 'icon-btn', type: 'button', title: 'Move up', disabled: ri === 0, onclick: () => change((c) => { const a = c.statusline.rows; [a[ri - 1], a[ri]] = [a[ri], a[ri - 1]] }) }, '↑'),
    h('button', { class: 'icon-btn', type: 'button', title: 'Move down', disabled: ri === s.rows.length - 1, onclick: () => change((c) => { const a = c.statusline.rows; [a[ri + 1], a[ri]] = [a[ri], a[ri + 1]] }) }, '↓'),
    h('button', { class: 'icon-btn', type: 'button', title: 'Delete row (its components return to Available)', onclick: () => change((c) => { c.statusline.rows.splice(ri, 1) }) }, '✕'))
  const chips = h('div', { class: 'chips' }, r.items.map((it, ii) => chipEl(r, ri, it, ii)), r.items.length ? null : h('span', { class: 'empty-note' }, 'Empty row — drag components here.'))
  chips.ondragover = (e) => {
    if (!dragging || dragging.type !== 'chip' || dragging.kind !== r.kind) return
    e.preventDefault()
    clearDropMarks(); chips.classList.add('drop-target')
    const idx = dropIndex(chips, e)
    const target = chips.querySelectorAll('.chip')[idx]
    if (target) target.classList.add('drop-before')
  }
  chips.ondragleave = (e) => { if (!chips.contains(e.relatedTarget)) chips.classList.remove('drop-target') }
  chips.ondrop = (e) => {
    if (!dragging || dragging.type !== 'chip' || dragging.kind !== r.kind) return
    e.preventDefault()
    let idx = dropIndex(chips, e)
    const d = dragging
    change((c) => {
      let item = { id: d.id }
      if (d.from) {
        item = c.statusline.rows[d.from.row].items.splice(d.from.idx, 1)[0]
        if (d.from.row === ri && d.from.idx < idx) idx--
      }
      c.statusline.rows[ri].items.splice(idx, 0, item)
    })
  }
  const box = h('div', { class: 'srow' }, head, chips)
  if (selChip && selChip.row === ri) { const ed = chipEditor(r, ri); if (ed) box.append(ed) }
  box.ondragover = (e) => { if (dragging && dragging.type === 'row' && dragging.from !== ri) { e.preventDefault(); clearDropMarks(); box.classList.add('drop-before') } }
  box.ondrop = (e) => {
    if (!dragging || dragging.type !== 'row') return
    e.preventDefault()
    const from = dragging.from
    change((c) => { const a = c.statusline.rows; const [row] = a.splice(from, 1); a.splice(ri, 0, row) })
  }
  return box
}
function dropIndex(chips, e) {
  const list = [...chips.querySelectorAll('.chip')]
  for (let i = 0; i < list.length; i++) {
    const b = list[i].getBoundingClientRect()
    if (e.clientY < b.top) return i
    if (e.clientY <= b.bottom && e.clientX < b.left + b.width / 2) return i
  }
  return list.length
}
function chipEl(r, ri, it, ii) {
  const on = it.on !== false
  const sel = selChip && selChip.row === ri && selChip.id === it.id
  const el = h('span', { class: `chip ${on ? '' : 'off'} ${sel ? 'sel' : ''}`, draggable: 'true', tabindex: '0', role: 'button', title: `${(S.components[it.id] || S.meters[it.id]).name} — click to edit`,
    onclick: (e) => { if (e.target.closest('button')) return; selChip = sel ? null : { row: ri, id: it.id }; renderEditor() },
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selChip = sel ? null : { row: ri, id: it.id }; renderEditor() } } },
  h('span', { class: 'sw', style: { background: chipColor(it.id) } }), it.label || CHIP[it.id],
  h('button', { type: 'button', title: on ? 'Hide' : 'Show', 'aria-label': `${on ? 'Hide' : 'Show'} ${CHIP[it.id]}`, onclick: () => change((c) => { const x = c.statusline.rows[ri].items[ii]; if (x.on === false) delete x.on; else x.on = false }) }, on ? '◉' : '○'),
  h('button', { type: 'button', title: 'Remove from the status line', 'aria-label': `Remove ${CHIP[it.id]}`, onclick: () => change((c) => { c.statusline.rows[ri].items.splice(ii, 1); if (selChip && selChip.id === it.id) selChip = null }) }, '×'))
  if (r.kind === 'inline' && it.sepAfter !== undefined && ii < r.items.length - 1) el.append(h('span', { class: 'sepafter' }, it.sepAfter || '␣'))
  el.ondragstart = (e) => { dragging = { type: 'chip', id: it.id, kind: r.kind, from: { row: ri, idx: ii } }; e.dataTransfer.setData('text/plain', it.id); e.dataTransfer.effectAllowed = 'move' }
  el.ondragend = () => { dragging = null; clearDropMarks() }
  return el
}
function chipEditor(r, ri) {
  const ii = r.items.findIndex((x) => x.id === selChip.id)
  if (ii < 0) return null
  const it = r.items[ii]
  const kids = []
  if (LABELLED.has(it.id)) {
    const def = S.meters[it.id] ? S.meters[it.id].label : { tokens: 'Tokens', cost: 'Cost', duration: 'Time', api_time: 'API', cache: 'Cache', agent: 'Agent', worktree: 'Worktree', style: 'Style', pr: 'PR' }[it.id]
    kids.push(h('label', { class: 'field' }, h('span', {}, 'Label text'), h('input', { type: 'text', value: it.label || '', placeholder: def, maxlength: 24,
      oninput: (e) => change((c) => { const x = c.statusline.rows[ri].items[ii]; if (e.target.value.trim()) x.label = e.target.value; else delete x.label }, `label.${it.id}`, false) })))
  }
  if (r.kind === 'inline') {
    kids.push(h('label', { class: 'field' }, h('span', {}, 'Separator after it'), h('select', { onchange: (e) => change((c) => { const x = c.statusline.rows[ri].items[ii]; if (e.target.value === '__row') delete x.sepAfter; else x.sepAfter = e.target.value }) },
      h('option', { value: '__row', selected: it.sepAfter === undefined }, `Row default (${r.sep || 'space'})`), SEPS.map(([v, t]) => h('option', { value: v, selected: it.sepAfter === v }, t)))))
  }
  for (const k of COLOR_OF[it.id]) kids.push(h('div', { style: { gridColumn: '1 / -1' } }, slColor(k, COLOR_NAMES[k])))
  kids.push(h('div', { style: { gridColumn: '1 / -1', color: 'var(--faint)', fontSize: '12px' } }, (S.components[it.id] || S.meters[it.id]).name, ' — shown only when Claude Code provides the value.'))
  return h('div', { class: 'chip-editor' }, kids)
}

// ───────────────────────── Meters pane ─────────────────────────
function paneMeters() {
  const b = cfg.statusline.bar
  const styles = h('div', { class: 'bar-styles' }, Object.entries(S.barStyles).map(([id, name]) => {
    const [f, e] = GLYPHS[id] || ['#', '-']
    return h('button', { type: 'button', class: `bar-style ${b.style === id ? 'on' : ''}`, onclick: () => change((c) => { c.statusline.bar.style = id }) },
      h('span', { class: 'glyphs' }, id === 'ascii' ? '[' : '', h('span', { style: { color: b.colors[0] } }, f.repeat(6)), h('span', { style: { color: b.track } }, e.repeat(4)), id === 'ascii' ? ']' : ''), h('small', {}, name))
  }))
  const [t1, t2, t3] = b.thresholds
  const strip = h('div', { class: 'threshold-strip', style: { background: `linear-gradient(90deg, ${b.colors[0]} 0 ${t1}%, ${b.colors[1]} ${t1}% ${t2}%, ${b.colors[2]} ${t2}% ${t3}%, ${b.colors[3]} ${t3}% 100%)` } })
  const thr = (i, label) => {
    const lo = i === 0 ? 1 : b.thresholds[i - 1], hi = i === 2 ? 100 : b.thresholds[i + 1]
    return range(label, `statusline.bar.thresholds.${i}`, lo, hi, 1, { rerender: true })
  }
  return [
    h('h2', {}, 'Meters and progress bars'),
    h('p', { class: 'lead' }, 'Context, 5-hour and weekly usage (and a spend limit when your plan has one). Bars fill with the share used; their colour follows the thresholds below.'),
    card('Bar style', null, styles, h('div', { class: 'grid2', style: { marginTop: '12px' } }, range('Bar width (cells)', 'statusline.bar.width', 4, 40), colorField('Empty part of the bar', null, () => b.track, (v) => change((c) => { c.statusline.bar.track = v }, 'track', false)))),
    card('Colour by usage', 'the “% used” text uses the same colour', strip, h('div', { class: 'scale' }, h('span', {}, '0%'), h('span', {}, `${t1}%`), h('span', {}, `${t2}%`), h('span', {}, `${t3}%`), h('span', {}, '100%')),
      h('div', { class: 'grid3', style: { marginTop: '10px' } }, thr(0, 'Level 2 from'), thr(1, 'Level 3 from'), thr(2, 'Level 4 from')),
      h('div', { class: 'color-list', style: { marginTop: '8px' } },
        ['Below level 2 (calm)', 'Level 2 (attention)', 'Level 3 (high)', 'Level 4 (critical)'].map((label, i) => colorField(label, null, () => b.colors[i], (v) => change((c) => { c.statusline.bar.colors[i] = v }, `bc${i}`, false))))),
    card('What each meter shows', null,
      h('div', { class: 'row-inline' }, toggle('Bar', 'statusline.meters.showBar'), toggle('% used', 'statusline.meters.showUsed'), toggle('% left', 'statusline.meters.showLeft'),
        toggle('Details line', 'statusline.meters.showDetail'), toggle('Remaining tokens', 'statusline.meters.showRemaining'), toggle('Reset countdown', 'statusline.meters.showCountdown')),
      h('div', { class: 'grid2', style: { marginTop: '12px' } }, range('Space after labels', 'statusline.meters.labelGap', 1, 8), range('Space between columns', 'statusline.meters.columnGap', 1, 8))),
    card('Warnings', 'listed in the Warnings component', range('Warn when a meter reaches (% used)', 'statusline.warnAt', 1, 100),
      h('p', { class: 'empty-note' }, 'Warnings come only from real data: a meter at or above this level, a cold prompt cache, bypass-permissions mode, and Git conflicts or a branch behind its remote (when the Git component is shown).')),
  ]
}

// ───────────────────────── Status colours pane ─────────────────────────
function paneColors() {
  return [
    h('h2', {}, 'Status line colours'),
    h('p', { class: 'lead' }, 'Each part of the status line has its own colour. Click a swatch or type a HEX value.'),
    ...COLOR_GROUPS.map(([g, keys]) => card(g, null, h('div', { class: 'color-list' }, keys.map((k) => slColor(k, COLOR_NAMES[k]))))),
  ]
}

// ───────────────────────── Claude Code theme pane ─────────────────────────
function paneTheme() {
  const active = S.themeSetting === S.themeSlug
  return [
    h('h2', {}, 'Claude Code theme'),
    h('p', { class: 'lead' }, 'Colours Claude Code itself uses: your message background, prompt box, spinner, modes, diffs and more. Untoggled tokens use the base theme. Claude Code reloads the theme file instantly.'),
    card('Base and activation', null,
      h('div', { class: 'grid2' },
        select('Base theme', 'theme.base', S.bases.map((b) => [b, b]), { rerender: true }),
        h('div', { class: 'field' }, h('span', {}, 'Used by Claude Code'),
          active ? h('span', { class: 'pill ok', style: { alignSelf: 'flex-start' } }, `Active (${S.themeSlug})`)
            : h('div', { class: 'row-inline' }, h('span', { class: 'pill warn' }, `Now: ${S.themeSetting || 'default'}`), btn('Activate theme', activate))))),
    ...S.tokens.map((g) => card(g.group, null, h('div', { class: 'color-list wide' }, g.tokens.map(([k, label]) => {
      const on = !!cfg.theme.overrides[k]
      return colorField(k, label, () => cfg.theme.overrides[k], (v) => change((c) => { c.theme.overrides[k] = v }, `tok.${k}`, false),
        { placeholder: baseOf()[k] || '#808080', inherit: { on, toggle: (yes, val) => change((c) => { if (yes) c.theme.overrides[k] = val; else delete c.theme.overrides[k] }, null, false) } })
    })))),
  ]
}
async function activate() {
  if (!await dialog({ title: 'Activate the applied theme?', text: 'This changes the theme in Claude Code settings. The manager backs up the existing settings first.', input: false, ok: 'Activate' })) return
  try { const r = await api('/api/activate', { confirm: true }); S = r.state; toast('Claude Code now uses this theme.'); renderEditor() } catch (e) { toast(e.message, 'err') }
}

// ───────────────────────── Terminal pane ─────────────────────────
function paneTerminal() {
  const t = cfg.terminal
  const fonts = S.fonts || []
  const list = h('datalist', { id: 'fontList' }, fonts.map((f) => h('option', { value: f.name }, f.mono ? 'monospace' : '')))
  const quick = ['Menlo', 'DejaVu Sans Mono', 'Ubuntu Mono', 'Cascadia Mono', 'Cascadia Code', 'Consolas', 'JetBrains Mono', 'Fira Code', 'Lucida Console', 'Courier New']
    .filter((n) => !fonts.length || fonts.some((f) => f.name === n))
  const ansi = (k) => colorField(k.replace(/^bright/, 'bright ').replace(/^./, (m) => m.toUpperCase()), null, () => t.scheme[k], (v) => change((c) => { c.terminal.scheme[k] = v }, `ansi.${k}`, false))
  return [
    h('h2', {}, 'Terminal and font'),
    h('p', { class: 'lead' }, S.terminalAvailable ? 'A separate Windows Terminal profile controls font, spacing and colours.' : 'Preview and export only. Set fonts and colours in your terminal manually. Automatic profiles require Windows Terminal and Claude Code.'),
    S.terminalAvailable && card('Windows Terminal profile', null,
      h('div', { class: 'row-inline' }, toggle('Create and update the “Claude Code” profile', 'terminal.enabled', { rerender: true })),
      h('div', { class: 'grid2', style: { marginTop: '12px' } }, textField('Profile name', 'terminal.profileName', { max: 40 }), textField('Start in folder', 'terminal.startingDirectory', { max: 260, placeholder: '%USERPROFILE%' })),
      h('div', { class: 'row-inline', style: { marginTop: '12px' } }, btn('Open Claude Code in Windows Terminal', openTerminal, { disabled: !S.fragmentExists, title: S.fragmentExists ? '' : 'Apply first' }),
        h('span', { class: 'empty-note' }, 'After Apply, open a new Windows Terminal window to load profile changes.'))),
    card('Font', 'Use a monospace font for aligned meters', list,
      h('div', { class: 'grid2' },
        textField('Font family', 'terminal.fontFace', { list: 'fontList', max: 64 }),
        range('Size (pt)', 'terminal.fontSize', 6, 32, 0.5),
        select('Weight', 'terminal.fontWeight', S.weights.map((w) => [w, w])),
        select('Bold text drawn as', 'terminal.intenseTextStyle', [['bold', 'Bold font'], ['bright', 'Brighter colour'], ['all', 'Bold and brighter'], ['none', 'Normal']]),
        range('Line height', 'terminal.cellHeight', 0.8, 2, 0.05),
        range('Letter spacing (cell width)', 'terminal.cellWidth', 0.5, 0.9, 0.01)),
      h('div', { class: 'row-inline', style: { marginTop: '10px' } }, h('span', { class: 'empty-note' }, 'Quick pick:'), quick.map((n) => btn(n, () => change((c) => { c.terminal.fontFace = n }), { cls: 'small' }))),
      fonts.length ? null : h('p', { class: 'empty-note' }, S.fonts ? 'Font discovery unavailable. Enter a family name manually.' : 'Reading installed fonts…')),
    card('Window', null, h('div', { class: 'grid2' },
      range('Padding (px)', 'terminal.padding', 0, 40),
      range('Opacity (%)', 'terminal.opacity', 20, 100),
      select('Cursor', 'terminal.cursorShape', S.cursors.map((c) => [c, c])))),
    card('Terminal colours', 'background and the 16 ANSI colours',
      h('div', { class: 'color-list' }, colorField('Background', null, () => t.scheme.background, (v) => change((c) => { c.terminal.scheme.background = v }, 'bg', false)),
        colorField('Foreground', null, () => t.scheme.foreground, (v) => change((c) => { c.terminal.scheme.foreground = v }, 'fg', false)),
        colorField('Cursor', null, () => t.scheme.cursorColor, (v) => change((c) => { c.terminal.scheme.cursorColor = v }, 'cur', false)),
        colorField('Selection', null, () => t.scheme.selectionBackground, (v) => change((c) => { c.terminal.scheme.selectionBackground = v }, 'selbg', false))),
      h('div', { class: 'color-list', style: { marginTop: '10px' } }, S.ansi.map(ansi))),
  ]
}
async function openTerminal() { try { await api('/api/open-terminal', {}); toast('Opening Claude Code in Windows Terminal…') } catch (e) { toast(e.message, 'err') } }

// ───────────────────────── Themes pane ─────────────────────────
function swatch(c) {
  const s = c.statusline.colors, bg = c.terminal.scheme.background
  const sp = (col, t, b) => h('span', { style: { color: col, fontWeight: b ? 700 : 400 } }, t)
  return h('div', { class: 'swatch', style: { background: bg } },
    h('div', {}, sp(s.model, '◆ Opus 5.5', 1), sp(s.separator, ' · '), sp(s.effort, 'High', 1), sp(s.separator, ' · '), sp(s.thinking_on, 'Thinking', 1), sp(s.separator, ' │ '), sp(s.project, 'Project', 1)),
    h('div', {}, sp(s.label_context, 'Context ', 1), sp(c.statusline.bar.colors[0], '▮▮▮▮▮'), sp(c.statusline.bar.track, '▮▮▮'), sp(c.statusline.bar.colors[0], ' 42% used', 1), sp(s.separator, ' │ '), sp(s.label_five_hour, '5h', 1)),
    h('div', {}, sp(c.theme.overrides.claude || '#d77757', '✻ '), sp(s.dim, 'Thinking… '), sp(s.label_cost, 'Cost ', 1), sp(s.value, '$3.54')))
}
function paneThemes() {
  const cur = JSON.stringify(cfg)
  const presetCards = S.presets.map((p) => h('div', { class: `theme-card ${JSON.stringify(p.config) === cur ? 'current' : ''}` }, swatch(p.config),
    h('div', { class: 'body' }, h('b', {}, p.name, p.id === 'codex' ? h('span', { class: 'pill ok', style: { marginLeft: '8px' } }, 'Default') : null), h('p', {}, p.description),
      h('div', { class: 'acts' }, btn('Load', () => { loadConfig(p.config); toast(`Loaded “${p.name}”. Press Apply to use it.`) }, { cls: 'small' }),
        btn('Load & apply', async () => { loadConfig(p.config); await applyNow() }, { cls: 'small' }),
        btn('Duplicate', () => duplicate(p.config), { cls: 'small' })))))
  const mine = S.themes.map((t) => h('div', { class: `theme-card ${savedId === t.id ? 'current' : ''}` }, swatch(t.config),
    h('div', { class: 'body' }, h('b', {}, t.name), h('p', {}, savedId === t.id ? 'Editing now' : `Saved ${new Date(t.mtime).toLocaleString()}`),
      h('div', { class: 'acts' },
        btn('Load', () => { loadConfig(t.config, { savedId: t.id }); toast(`Loaded “${t.name}”.`) }, { cls: 'small' }),
        btn('Rename', () => rename(t), { cls: 'small' }), btn('Duplicate', () => duplicate(t.config), { cls: 'small' }),
        btn('Export', () => exportConfig(t.config), { cls: 'small' }), btn('Delete', () => removeTheme(t), { cls: 'small danger' })))))
  return [
    h('h2', {}, 'Themes and presets'),
    h('p', { class: 'lead' }, 'A theme bundles the status line layout and colours, the Claude Code theme and the terminal profile. Load one into the editor, adjust, then Apply.'),
    card('Built-in presets', 'read-only — duplicate to customise', h('div', { class: 'theme-grid' }, presetCards)),
    card('My themes', null, h('div', { class: 'row-inline', style: { marginBottom: '10px' } }, btn('Save current as…', saveAs), btn('Import…', () => $('fileInput').click()), btn('Restore defaults', restoreDefaults)),
      S.themes.length ? h('div', { class: 'theme-grid' }, mine) : h('p', { class: 'empty-note' }, 'No saved themes yet. “Save as…” keeps the current design here.')),
    card('Apply history', 'each Apply keeps a copy of the previous files',
      S.history.length ? h('ul', { class: 'history' }, S.history.map((x, i) => h('li', {}, new Date(x.at).toLocaleString(), ' — before applying ', h('b', {}, x.name || 'the first appearance'), ` (${x.reason})`, i === 0 ? ' ← “Undo apply” restores this' : ''))) : h('p', { class: 'empty-note' }, 'Nothing applied yet.'),
      btn('Undo last apply', undoApply, { disabled: !S.history.length })),
  ]
}
async function duplicate(c) {
  const name = await dialog({ title: 'Duplicate theme', text: 'Name for the copy:', value: `${c.name} copy` })
  if (!name) return
  try { const r = await api('/api/themes/save', { config: { ...clone(c), name } }); S = r.state; loadConfig(r.config, { savedId: r.id }); toast(`Saved “${name}” to My themes.`) } catch (e) { toast(e.message, 'err') }
}
async function rename(t) {
  const name = await dialog({ title: 'Rename theme', value: t.name })
  if (!name) return
  try {
    const r = await api('/api/themes/save', { config: { ...clone(t.config), name }, id: t.id }); S = r.state
    if (savedId === t.id) { cfg.name = name; $('themeName').value = name; updateStatus() }
    renderEditor(); toast('Renamed.')
  } catch (e) { toast(e.message, 'err') }
}
async function removeTheme(t) {
  const ok = await dialog({ title: `Delete “${t.name}”?`, text: 'This removes it from My themes. The applied appearance is not changed.', input: false, ok: 'Delete' })
  if (!ok) return
  try { const r = await api('/api/themes/delete', { id: t.id }); S = r.state; if (savedId === t.id) savedId = null; renderEditor(); toast('Deleted.') } catch (e) { toast(e.message, 'err') }
}

// ───────────────────────── Help pane ─────────────────────────
function paneHelp() {
  const row = (what, how, cls, note) => h('tr', {}, h('td', {}, what), h('td', { class: cls }, how), h('td', {}, note))
  return [
    h('h2', {}, 'Help & diagnostics'),
    h('p', { class: 'lead' }, 'Everything here uses Claude Code’s documented options (status line command, custom theme file) and a separate Windows Terminal profile. Claude Code itself is never modified. This project is not affiliated with Anthropic.'),
    card('Diagnostics', null, h('p', {}, 'Copy a short report to include in a bug report. It lists versions, connection state and detected problems, with your home folder shortened to ~. It never includes settings contents, tokens or conversation data.'),
      h('div', { class: 'row-inline' }, btn('Copy diagnostics', copyDiagnostics, { cls: 'primary' }), btn('Connection details', () => go('connection'), { cls: 'ghost' }), link('issues', 'Report a problem'))),
    card('Support', null, h('table', { class: 'support' },
      h('tr', {}, h('th', {}, 'Area'), h('th', {}, 'Status'), h('th', {}, 'How / limits')),
      row('Status line layout, components, colours, bars', 'Full', 'yes', 'statusline.js reads ~/.claude/appearance-manager-data/config.json on every refresh.'),
      row('Permission mode in the status line', 'Partial', 'part', 'An optional hook records it at each prompt and turn end, so it can lag after Shift+Tab until your next message.'),
      row('Active tasks', 'Not available', 'no', 'Claude Code exposes no task data to the status line (only an agent name, shown when set).'),
      row('Your message background, prompt border, spinner, modes, diffs, usage meter, subagent colours', 'Full', 'yes', 'Claude Code theme tokens (~/.claude/themes/appearance-manager.json, hot-reloaded).'),
      row('Assistant text colour', 'Partial', 'part', 'The “text” token colours all text; there is no separate token for replies.'),
      row('Headings, tables, code blocks, links, inline code', 'Not available', 'no', 'Claude Code draws Markdown with fixed styles derived from its theme; no tokens exist for them.'),
      row('Tool-call rows, progress and success lines', 'Partial', 'part', 'Coloured through success, error, warning, inactive and claude tokens only.'),
      row('Font family, size, weight, line height, letter spacing', 'Via terminal', 'part', 'Terminal-level: set in the separate “Claude Code” Windows Terminal profile. VS Code or other terminals keep their own fonts.'),
      row('Background colour and ANSI palette', 'Via terminal', 'part', 'Same Windows Terminal profile and colour scheme.'))),
    card('Files', null,
      ...Object.entries({ 'Appearance (status line)': S.paths.config, 'Claude Code theme': S.paths.theme, 'Windows Terminal profile': S.paths.fragment, 'Status line script': S.paths.statusline, 'Claude Code settings': S.paths.settings, 'My themes': S.paths.themes, 'Apply history (undo)': S.paths.history, 'Backups': S.paths.backups })
        .map(([k, v]) => h('div', { style: { marginBottom: '6px' } }, h('div', {}, k), h('div', { class: 'path' }, v)))),
    card('Shortcuts', null, h('p', { class: 'empty-note' }, 'Ctrl+Z / Ctrl+Y undo and redo edits · Ctrl+S save · Ctrl+Enter apply · drag chips to arrange the status line.'),
      btn('Close the manager', async () => { try { await api('/api/quit', {}) } catch { /* closing */ } window.close() })),
  ]
}

// ───────────────────────── preview ─────────────────────────
let previewTimer = null, previewSeq = 0
function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(renderPreview, 90) }
function ansiNodes(text) {
  const frag = document.createDocumentFragment()
  for (const line of text.split('\n')) {
    const div = h('div', { class: 'line' })
    let fg = null, bg = null, bold = false
    const re = /\x1b\[([0-9;]*)m/g
    let last = 0, m
    const push = (t) => { if (!t) return; const sp = document.createElement('span'); sp.textContent = t; if (fg) sp.style.color = fg; if (bg) sp.style.background = bg; if (bold) sp.style.fontWeight = '700'; div.append(sp) }
    while ((m = re.exec(line))) {
      push(line.slice(last, m.index)); last = re.lastIndex
      const p = m[1].split(';').map(Number)
      for (let i = 0; i < p.length; i++) {
        const c = p[i]
        if (c === 0) { fg = null; bg = null; bold = false } else if (c === 1) bold = true
        else if ((c === 38 || c === 48) && p[i + 1] === 2) { const v = `rgb(${p[i + 2]},${p[i + 3]},${p[i + 4]})`; if (c === 38) fg = v; else bg = v; i += 4 }
        else if ((c === 38 || c === 48) && p[i + 1] === 5) { const v = xterm(p[i + 2]); if (c === 38) fg = v; else bg = v; i += 2 }
      }
    }
    push(line.slice(last))
    frag.append(div)
  }
  return frag
}
function xterm(n) {
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})` }
  if (n >= 16) { const c = [0, 95, 135, 175, 215, 255], i = n - 16; return `rgb(${c[Math.floor(i / 36)]},${c[Math.floor(i / 6) % 6]},${c[i % 6]})` }
  return ['#000', '#c00', '#0c0', '#cc0', '#00c', '#c0c', '#0cc', '#ccc', '#666', '#f33', '#3f3', '#ff3', '#33f', '#f3f', '#3ff', '#fff'][n] || '#ccc'
}
const WEIGHT_CSS = { thin: 100, 'extra-light': 200, light: 300, 'semi-light': 350, normal: 400, medium: 500, 'semi-bold': 600, bold: 700, 'extra-bold': 800, black: 900, 'extra-black': 950 }
async function renderPreview() {
  const seq = ++previewSeq
  let res
  try { res = await api('/api/preview', { config: cfg, cols: previewCols, sample }) } catch (e) { if (seq === previewSeq) $('termBody').replaceChildren(h('div', { class: 'line' }, `Preview failed: ${e.message}`)); return }
  if (seq !== previewSeq) return
  if (sample==='live') $('sampleSel').options[0].textContent=res.label
  const t = cfg.terminal, sc = t.scheme
  const px = t.fontSize * 96 / 72
  const body = $('termBody')
  Object.assign(body.style, {
    background: sc.background, color: tok('text'), fontFamily: `"${t.fontFace}", "Cascadia Mono", Consolas, monospace`, fontSize: `${px}px`,
    fontWeight: WEIGHT_CSS[t.fontWeight] || 400, lineHeight: String(t.cellHeight), padding: `${t.padding + 4}px ${t.padding + 6}px`,
    letterSpacing: `${((t.cellWidth - 0.6) * px).toFixed(2)}px`, width: `calc(${previewCols}ch + ${2 * (t.padding + 6)}px)`, opacity: String(t.opacity / 100),
  })
  $('term').style.background = sc.background
  $('termTab').textContent = t.profileName
  body.replaceChildren(conversation(), ansiNodes(res.ansi), modeLine())
  // Overflow: the renderer fits its rows to the width Claude Code reports; flag any row that still exceeds it.
  const plain = res.ansi.replace(/\x1b\[[0-9;]*m/g, '').split('\n')
  const wide = plain.map((l, i) => [i + 1, [...l].length]).filter(([, n]) => n > previewCols)
  $('overflowNote').textContent = wide.length ? `Row ${wide.map(([i]) => i).join(', ')} is wider than ${previewCols} columns and will be cut off.` : ''
  $('overflowNote').hidden = !wide.length
  fitPreview()
}
function fitPreview() {
  const term = $('term')
  term.style.zoom = '1'
  if (!$('fitBox').checked) return
  const avail = $('preview').clientWidth - 34
  const body = $('termBody')
  const natural = Math.max(term.offsetWidth, body.scrollWidth + 2)
  if (natural > avail && avail > 0) term.style.zoom = String((avail - 2) / natural)
}
function conversation() {
  const sp = (col, text, extra = {}) => h('span', { style: { color: col, ...extra } }, text)
  const line = (...k) => h('div', { class: 'line' }, ...k)
  const ubg = tok('userMessageBackground')
  const prompt = h('div', { class: 'line', style: { background: ubg, margin: '0 -1ch', padding: '0 1ch' } }, sp(tok('subtle'), '> '), sp(tok('text'), 'Count only completed tasks in the example app'))
  return h('div', {},
    prompt, line(' '),
    line(sp(tok('text'), '● '), sp(tok('text'), 'I’ll check the counter and run the tests.')), line(' '),
    line(sp(tok('success'), '● '), sp(tok('text'), 'Bash', { fontWeight: 700 }), sp(tok('text'), '(npm run check)')),
    line(sp(tok('inactive'), '  ⎿  Example tests passed')), line(' '),
    line(sp(tok('success'), '● '), sp(tok('text'), 'Update', { fontWeight: 700 }), sp(tok('text'), '(src/tasks.ts)')),
    line(sp(tok('inactive'), '  ⎿  Updated src/tasks.ts with 1 addition and 1 removal')),
    h('div', { class: 'line', style: { background: tok('diffRemoved') } }, sp(tok('text'), '      12 -   const total = tasks.length')),
    h('div', { class: 'line', style: { background: tok('diffAdded') } }, sp(tok('text'), '      12 +   const total = tasks.filter(isDone).length')), line(' '),
    line(sp(tok('text'), '● '), sp(tok('text'), 'Task summary', { fontWeight: 700 })),
    line(sp(tok('text'), '  Completed tasks now appear in '), sp(tok('permission'), 'summary.md'), sp(tok('text'), '.')),
    line(sp(tok('warning'), '  ⚠ Two tasks are pending.')),
    line(sp(tok('error'), '  ✗ One task failed.')), line(' '),
    line(sp(tok('claude'), '✻ '), sp(tok('claude'), 'Checking… '), sp(tok('inactive'), '(12s · esc to interrupt)')),
    h('div', { class: 'line', style: { borderTop: `1px solid ${tok('promptBorder')}`, borderBottom: `1px solid ${tok('promptBorder')}`, margin: '4px 0' } }, sp(tok('text'), '> '), sp(tok('inactive'), 'Ask Claude anything…')))
}
function modeLine() {
  return h('div', { class: 'line' }, h('span', { style: { color: tok('warning') } }, '⏵⏵ auto mode on '), h('span', { style: { color: tok('inactive') } }, '(shift+tab to cycle)'))
}

// ───────────────────────── top bar actions ─────────────────────────
function updateStatus() {
  const dirty = JSON.stringify(cfg) !== appliedJSON
  const p = $('statusPill')
  p.textContent = dirty ? 'Not applied' : 'Applied'
  p.className = `pill ${dirty ? 'warn' : 'ok'}`
  p.title = dirty ? 'The preview shows edits that Claude Code does not use yet. Press Apply.' : 'The preview matches what Claude Code uses.'
  const ps = $('previewState')
  if (ps) { ps.textContent = dirty ? 'Preview: unapplied edits' : 'Preview: applied appearance'; ps.className = `pill ${dirty ? 'warn' : 'ok'}` }
  $('undoBtn').disabled = !undoStack.length
  $('redoBtn').disabled = !redoStack.length
  $('undoApplyBtn').disabled = !(S && S.history.length)
}
async function applyNow() {
  try {
    const r = await api('/api/apply', { config: cfg, reason: 'apply' })
    S = r.state
    cfg = clone(r.config); appliedJSON = JSON.stringify(r.config)
    $('themeName').value = cfg.name
    updateStatus(); renderEditor(); schedulePreview()
    toast(CONN && CONN.statusLine.state === 'managed' ? 'Appearance applied. Claude Code picks it up on its next refresh.' : 'Appearance files written. Connect Claude Code (Connection) to use the status line.')
    if (tab === 'overview') renderEditor()
    for (const n of r.notes || []) toast(n, 'warn')
  } catch (e) { toast(`Apply failed: ${e.message}`, 'err') }
}
async function undoApply() {
  const ok = await dialog({ title: 'Undo the last Apply?', text: 'Restores the status line, Claude Code theme and terminal profile files as they were before the last Apply.', input: false, ok: 'Undo apply' })
  if (!ok) return
  try {
    const r = await api('/api/undo', { confirm: true })
    S = r.state
    const c = S.active || S.presets[0].config
    appliedJSON = S.active ? JSON.stringify(c) : ''; loadConfig(c)
    toast('Restored the previous appearance.')
  } catch (e) { toast(e.message, 'err') }
}
async function restoreDefaults() {
  const ok = await dialog({ title: 'Restore defaults?', text: 'Loads the Codex preset and applies it. You can undo this with “Undo apply”.', input: false, ok: 'Restore' })
  if (!ok) return
  loadConfig(S.presets.find((p) => p.id === 'codex').config)
  await applyNow()
}
async function save() {
  if (!savedId) return saveAs()
  try { const r = await api('/api/themes/save', { config: cfg, id: savedId }); S = r.state; toast(`Saved “${cfg.name}”.`); if (tab === 'themes') renderEditor() } catch (e) { toast(e.message, 'err') }
}
async function saveAs() {
  const name = await dialog({ title: 'Save theme as', text: 'Saved themes appear under Themes & presets.', value: cfg.name })
  if (!name) return
  cfg.name = name; $('themeName').value = name
  try { const r = await api('/api/themes/save', { config: cfg }); S = r.state; savedId = r.id; updateStatus(); toast(`Saved “${name}”.`); if (tab === 'themes') renderEditor() } catch (e) { toast(e.message, 'err') }
}
// Exports are meant to be shared: warn when text fields look like they contain personal paths or names.
function personalHints(c) {
  const hits = new Set()
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (/[A-Za-z]:[\\/]|\\\\|(^|[\s"'])\/(Users|home|root|mnt|Volumes)\//.test(v) || /~[\\/]/.test(v)) hits.add(`${key}: “${v.slice(0, 60)}”`)
    } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk(c, 'config')
  return [...hits]
}
async function exportConfig(c = cfg) {
  const hints = personalHints(c)
  if (hints.length) {
    const ok = await confirmBox({ title: 'Export includes personal paths', body: [h('p', {}, 'These fields look like folder paths from this computer. Anyone you share the file with will see them:'), h('ul', { class: 'issues' }, ...hints.slice(0, 8).map((x) => h('li', {}, h('code', {}, x)))), h('p', { class: 'note' }, 'Edit those fields first if you do not want to share them.')], ok: 'Export anyway' })
    if (!ok) return
  }
  const blob = new Blob([JSON.stringify({ format: 'claude-code-appearance', ...c }, null, 2)], { type: 'application/json' })
  const a = h('a', { href: URL.createObjectURL(blob), download: `${(c.name || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.claude-appearance.json` })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  toast('Exported.')
}
async function importFile(file) {
  try {
    if (file.size > 1 << 20) throw new Error('File is too large.')
    const raw = JSON.parse(await file.text())
    const r = await api('/api/validate', { config: raw })
    const s = await api('/api/themes/save', { config: r.config })
    S = s.state
    loadConfig(s.config, { savedId: s.id })
    toast(`Imported “${s.config.name}” into My themes. Press Apply to use it.`)
  } catch (e) { toast(`Import failed: ${e.message}`, 'err') }
}

// ───────────────────────── start ─────────────────────────
async function start() {
  if (!TOKEN) throw Error('Reopen the manager with its launcher to get a fresh access link.')
  S = await api('/api/state')
  appliedJSON = S.active ? JSON.stringify(S.active) : ''
  previewCols = S.liveCols ? Math.min(240, Math.max(40, S.liveCols)) : 160
  $('colsRange').value = previewCols; $('colsVal').textContent = previewCols
  $('sampleSel').replaceChildren(...Object.entries(S.samples).map(([k, v]) => h('option', { value: k }, v)))
  loadConfig(S.editing, { noUndo: true })
  renderTabs()
  $('themeName').oninput = (e) => change((c) => { c.name = e.target.value.slice(0, 60) || 'Untitled' }, 'name', false)
  $('undoBtn').onclick = () => { if (!undoStack.length) return; redoStack.push(JSON.stringify(cfg)); cfg = JSON.parse(undoStack.pop()); lastKey = ''; $('themeName').value = cfg.name; updateStatus(); schedulePreview(); renderEditor() }
  $('redoBtn').onclick = () => { if (!redoStack.length) return; undoStack.push(JSON.stringify(cfg)); cfg = JSON.parse(redoStack.pop()); lastKey = ''; $('themeName').value = cfg.name; updateStatus(); schedulePreview(); renderEditor() }
  $('revertBtn').onclick = () => { loadConfig(S.active || S.presets[0].config); toast('Reverted to the applied appearance.') }
  $('saveBtn').onclick = save
  $('saveAsBtn').onclick = saveAs
  $('exportBtn').onclick = () => exportConfig()
  $('importBtn').onclick = () => $('fileInput').click()
  $('fileInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f) }
  $('applyBtn').onclick = applyNow
  $('defaultsBtn').onclick = restoreDefaults
  $('undoApplyBtn').onclick = undoApply
  $('sampleSel').onchange = (e) => { sample = e.target.value; schedulePreview() }
  $('colsRange').oninput = (e) => { previewCols = +e.target.value; $('colsVal').textContent = previewCols; schedulePreview() }
  $('fitBox').onchange = fitPreview
  for (const b of document.querySelectorAll('[data-cols]')) b.onclick = () => { previewCols = +b.dataset.cols; $('colsRange').value = previewCols; $('colsVal').textContent = previewCols; schedulePreview() }
  window.addEventListener('resize', () => { clearTimeout(window.__fitT); window.__fitT = setTimeout(fitPreview, 120) })
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || !(e.ctrlKey || e.metaKey)) return
    const inText = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.type === 'text'
    if (e.key === 'z' && !inText) { e.preventDefault(); $('undoBtn').click() }
    else if ((e.key === 'y' || (e.shiftKey && e.key === 'Z')) && !inText) { e.preventDefault(); $('redoBtn').click() }
    else if (e.key === 's') { e.preventDefault(); save() }
    else if (e.key === 'Enter') { e.preventDefault(); applyNow() }
  })
  $('connPill').onclick = () => go('connection')
  refreshConnection({ version: false }).then(() => { renderTabs(); if (tab === 'overview' || tab === 'connection') renderEditor(); if (CONN) onboarding() })
  setInterval(() => api('/api/ping', {}).then((r) => {
    if (sample==='live' && r.timestamp !== S.timestamp) { S.timestamp=r.timestamp; schedulePreview() }
    if (r.fonts !== null && !S.fonts) api('/api/fonts').then((f) => { S.fonts = f.fonts; if (tab === 'terminal') renderEditor() }).catch(() => {})
  }).catch(() => {}), 5000)
  window.addEventListener('beforeunload', (e) => { if (JSON.stringify(cfg) !== appliedJSON) { e.preventDefault(); e.returnValue = '' } })
}
start().catch((e) => { document.body.prepend(h('div', { class: 'toast err', style: { margin: '20px' } }, `Could not start: ${e.message}`)) })
