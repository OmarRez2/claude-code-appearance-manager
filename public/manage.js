'use strict'
/* Claude Code Appearance Manager — overview, connection, backups, settings, diagnostics and first-run guide.
   Loaded before app.js; uses its helpers (h, api, btn, card, toast, S) at call time. */

let CONN = null // last connection status from /api/connection
let connBusy = false

const HEALTH = {
  connected: ['ok', 'Connected', 'Claude Code shows this status line in new sessions and after its next refresh.'],
  'needs-attention': ['warn', 'Connected, with suggestions', 'Review the compatibility and runtime details below.'],
  'not-connected': ['muted', 'Not connected', 'Claude Code does not use this status line yet. Editing and preview work without connecting.'],
  'third-party': ['muted', 'Another status line is configured', 'Claude Code uses a different status line. Connecting replaces it after a backup.'],
  conflict: ['warn', 'Changed outside the manager', 'The settings this manager wrote were edited by something else. Nothing is overwritten without asking.'],
  broken: ['err', 'Connected but not working', 'Check the findings below before repairing the connection.'],
  'settings-invalid': ['err', 'Claude settings cannot be read', 'settings.json is not valid JSON. Fix or restore it; the manager will not touch it until then.'],
}
const badge = (kind, text) => h('span', { class: `badge ${kind}` }, text)
const kv = (...rows) => h('dl', { class: 'kv' }, ...rows.flatMap(([k, v]) => v == null ? [] : [h('dt', {}, k), h('dd', {}, v)]))
const pathText = (p) => h('span', { class: 'path' }, p)
const link = (which, text) => h('button', { class: 'linkish', type: 'button', onclick: () => api('/api/open-link', { which }).catch((e) => toast(e.message, 'err')) }, text, ' ↗')

async function refreshConnection({ deep = true, version = false } = {}) {
  try { CONN = await api(`/api/connection?deep=${deep ? 1 : 0}&version=${version ? 1 : 0}`) } catch (e) { toast(`Could not read connection status: ${e.message}`, 'err') }
  updateConnPill()
  return CONN
}
function updateConnPill() {
  const p = $('connPill')
  if (!p || !CONN) return
  const SHORT = { connected: 'Claude Code: connected', 'needs-attention': 'Claude Code: connected', 'not-connected': 'Claude Code: not connected', 'third-party': 'Claude Code: other status line',
    conflict: 'Claude Code: changed elsewhere', broken: 'Claude Code: needs repair', 'settings-invalid': 'Claude Code: settings unreadable' }
  const [kind] = HEALTH[CONN.health] || ['muted']
  p.textContent = SHORT[CONN.health] || CONN.health
  p.className = `pill ${kind === 'ok' ? 'ok' : kind === 'muted' ? '' : kind === 'err' ? 'err' : 'warn'}`
  p.title = 'Claude Code connection: open Connection for details'
}

// ── rich confirmation dialog ──
function confirmBox({ title, body = [], ok = 'Continue', danger = false, extra = null }) {
  return new Promise((resolve) => {
    const d = h('dialog', { class: 'wide', 'aria-labelledby': 'cbTitle' })
    const opt = extra ? h('input', { type: 'checkbox', id: 'cbExtra' }) : null
    const form = h('form', { method: 'dialog' },
      h('h3', { id: 'cbTitle' }, title),
      h('div', { class: 'dlg-body' }, ...body),
      extra ? h('label', { class: 'check extra', for: 'cbExtra' }, h('span', { class: 'switch' }, opt, h('i')), extra) : null,
      h('div', { class: 'acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => d.close('cancel') }, 'Cancel'),
        h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'}`, value: 'ok', type: 'submit' }, ok)))
    d.append(form)
    d.addEventListener('close', () => { resolve(d.returnValue === 'ok' ? { ok: true, extra: !!opt?.checked } : null); d.remove() })
    document.body.append(d)
    d.showModal()
  })
}

// ── connection actions ──
function planBody(plan, verb) {
  const lines = []
  lines.push(h('p', {}, `${verb} updates one Claude Code settings file. Other settings in it are kept exactly as they are.`))
  lines.push(kv(['Settings file', pathText(plan.settingsFile)],
    ['Current status line', plan.existing === 'none' ? 'None configured' : plan.existing === 'managed' ? 'This manager’s status line' : h('span', {}, 'Another status line: ', h('code', {}, plan.previous || 'custom'))],
    ['New command', h('code', { class: 'wrap' }, plan.statusLine.command)],
    ['Node.js runtime', h('span', {}, plan.runtime.bundled ? `Bundled ${plan.runtime.version}, copied to a stable per-user folder` : `This computer’s Node.js ${plan.runtime.version}`, h('br'), pathText(plan.runtime.exe))],
    ['Permission hooks', plan.permissions ? 'Configured (records the permission mode at prompt and turn end)' : 'Not added'],
  ))
  lines.push(h('p', { class: 'note' }, 'If settings.json exists, a backup is saved before changing it. Disconnect restores the previous status line, unless it was changed outside the manager in the meantime.'))
  if (!plan.changes.statusLine && !plan.changes.hooks) lines.push(h('p', { class: 'note' }, 'The settings already match; only the engine and runtime files are refreshed.'))
  return lines
}
async function doConnect({ permissions = false, from = 'connection' } = {}) {
  if (connBusy) return
  let plan
  try { plan = (await api('/api/connection/plan', { permissions })).plan } catch (e) { return toast(e.message, 'err') }
  const replacing = plan.existing === 'third-party'
  const r = await confirmBox({ title: replacing ? 'Replace the current status line?' : 'Connect Claude Code', body: planBody(plan, 'Connecting'), ok: replacing ? 'Back up and replace' : 'Back up and connect' })
  if (!r) return false
  connBusy = true
  try {
    const res = await api('/api/connection/connect', { confirm: true, permissions, replace: replacing, revision: plan.revision })
    CONN = res.connection; S = res.state; updateConnPill()
    toast(res.changed.length ? 'Connected. Claude Code picks it up on its next status line refresh; restart open sessions if it does not appear.' : 'Already connected. Files refreshed.')
    if (from === 'connection' || from === 'overview') renderEditor()
    return true
  } catch (e) { toast(e.message, 'err'); return false } finally { connBusy = false }
}
async function doRepair() {
  let plan
  try { plan = (await api('/api/connection/plan', {})).plan } catch (e) { return toast(e.message, 'err') }
  const r = await confirmBox({ title: 'Repair the connection', body: planBody(plan, 'Repair'), ok: 'Back up and repair' })
  if (!r) return
  try {
    const res = await api('/api/connection/repair', { confirm: true, revision: plan.revision })
    CONN = res.connection; S = res.state; updateConnPill(); renderEditor()
    toast(res.changed.length ? 'Repaired. Restart open Claude Code sessions if the status line does not refresh.' : 'Engine and runtime verified. Settings already correct.')
  } catch (e) { toast(e.message, 'err') }
}
async function doDisconnect() {
  const conflicts = CONN.ledger.conflicts.filter(k => k === 'statusLine' || k === 'hooks')
  const conflict = conflicts.length > 0
  const r = await confirmBox({
    title: conflict ? 'Stop managing changed settings?' : 'Disconnect Claude Code',
    body: conflict
      ? [h('p', {}, `These settings were changed outside the manager: ${conflicts.join(', ')}. They will be left exactly as they are; the manager only stops tracking them.`)]
      : [h('p', {}, 'Restores the status line and hooks that were configured before you connected (or removes them if there were none).'),
        h('p', { class: 'note' }, 'Your saved themes, appearance settings, backups and preferences are kept. Other Claude Code settings are not touched.')],
    ok: conflict ? 'Stop managing' : 'Disconnect', danger: !conflict,
  })
  if (!r) return
  try {
    const res = await api('/api/connection/disconnect', { confirm: true, forget: conflict })
    CONN = res.connection; S = res.state; updateConnPill(); renderEditor()
    toast(res.forgotten?.length ? 'The manager no longer tracks those settings.' : res.restored.length ? 'Disconnected and restored the previous settings.' : 'Nothing was connected.')
  } catch (e) {
    if (/External change/.test(e.message)) { await refreshConnection(); return doDisconnect() }
    toast(e.message, 'err')
  }
}
async function setPermissions(on) {
  if (on) return doConnect({ permissions: true })
  toast('To remove permission hooks, disconnect and connect again without them.', 'warn')
}
async function changeConfigDir(dir) {
  try {
    if (S.app.restartable && !await confirmBox({ title: 'Switch configuration folder?', body: [h('p', {}, 'The manager will save this choice and restart. Unapplied edits will be discarded.')], ok: 'Save and restart' })) return
    const r = await api('/api/config-dir', { dir })
    S.prefs.claudeConfigDir = dir
    if (!r.restartRequired) return toast('That folder is already in use.')
    if (r.restartable) {
      await api('/api/restart', {})
      if (S.app.platform === 'linux') document.body.replaceChildren(h('p', { class: 'note' }, 'Configuration changed. Continue in the new manager tab and close this one.'))
    } else toast('Saved. Close the manager and open it again to use the new folder.', 'warn')
  } catch (e) { toast(e.message, 'err') }
}

// ── panes ──
function issueList(issues) {
  if (!issues.length) return null
  return h('ul', { class: 'issues' }, ...issues.map((i) => h('li', { class: i.level }, badge(i.level === 'error' ? 'err' : i.level === 'warning' ? 'warn' : 'muted', i.level === 'error' ? 'Problem' : i.level === 'warning' ? 'Check' : 'Note'), ' ', i.message)))
}
function connectionActions(c, compact = false) {
  const acts = []
  if (c.health === 'settings-invalid') return [btn('Open backups', () => go('backups'))]
  if (['not-connected', 'third-party'].includes(c.health)) acts.push(btn(c.health === 'third-party' ? 'Replace and connect…' : 'Connect…', () => doConnect({ from: compact ? 'overview' : 'connection' }), { cls: 'primary' }))
  if (c.engine.state !== 'modified' && (['broken', 'needs-attention'].includes(c.health) || (c.statusLine.state === 'managed' && !compact))) acts.push(btn('Repair…', doRepair, { cls: c.health === 'broken' ? 'primary' : '' }))
  if (c.ledger.managed.some(k => k === 'statusLine' || k === 'hooks')) acts.push(btn('Disconnect…', doDisconnect, { cls: compact ? 'ghost' : '' }))
  if (c.ledger.conflicts.some(k => k === 'statusLine' || k === 'hooks')) return [btn('Stop managing…', doDisconnect)]
  return acts
}
function paneOverview() {
  const out = [h('h2', {}, 'Overview'), h('p', { class: 'lead' }, 'Design a Claude Code status line and theme, preview it, then apply it. Nothing is written until you press Apply or Connect.')]
  if (!CONN) { out.push(card('Claude Code', null, h('p', { class: 'empty-note' }, 'Checking…'))); return out }
  const [kind, title, text] = HEALTH[CONN.health] || ['muted', CONN.health, '']
  out.push(h('div', { class: 'overview' },
    h('div', { class: `ov-card ${kind}` }, h('div', { class: 'ov-k' }, 'Status line connection'), h('div', { class: 'ov-v' }, title), h('p', {}, text),
      h('div', { class: 'row-inline' }, ...connectionActions(CONN, true), btn('Details', () => go('connection'), { cls: 'ghost' }))),
    h('div', { class: `ov-card ${JSON.stringify(cfg) === appliedJSON ? 'ok' : 'warn'}` }, h('div', { class: 'ov-k' }, 'Appearance'), h('div', { class: 'ov-v' }, cfg.name),
      h('p', {}, JSON.stringify(cfg) === appliedJSON ? 'The preview matches what is applied.' : S.active ? 'You have edits that are not applied yet.' : 'Nothing has been applied yet. Apply writes the status line, theme and terminal profile.'),
      h('div', { class: 'row-inline' }, btn('Apply', applyNow, { cls: JSON.stringify(cfg) === appliedJSON ? '' : 'primary' }), btn('Edit status line', () => go('statusline'), { cls: 'ghost' }), btn('Browse presets', () => go('themes'), { cls: 'ghost' }))),
    h('div', { class: `ov-card ${CONN.claude.installed ? 'ok' : 'muted'}` }, h('div', { class: 'ov-k' }, 'Claude Code'), h('div', { class: 'ov-v' }, CONN.claude.installed ? 'Found' : 'Not found'),
      h('p', {}, CONN.claude.installed ? 'Settings folder: ' : 'Preview mode: you can design and export without it. Settings folder: ', h('span', { class: 'path' }, CONN.config.dir)),
      CONN.claude.installed ? null : h('div', { class: 'row-inline' }, link('install-claude', 'How to install Claude Code'))),
  ))
  const problems = CONN.issues.filter((i) => i.level !== 'info')
  if (problems.length) out.push(card('Needs attention', null, issueList(problems)))
  out.push(card('Version', null, kv(['Application', `${S.app.version}${S.app.experimental ? ' (experimental build)' : ''}`], ['Installed as', DIST_NAMES[S.app.distribution] || S.app.distribution],
    ['Updates', S.updateAvailable ? h('span', {}, badge('warn', `${S.updateAvailable} available`), ' ', btn('View', () => go('settings'), { cls: 'small' })) : S.prefs.updateCheck ? 'Checked automatically once a day' : 'Checked only when you ask (Settings)'])))
  return out
}
const DIST_NAMES = { 'windows-installer': 'Windows installer', 'macos-app': 'macOS app', deb: 'Debian/Ubuntu package', appimage: 'AppImage', portable: 'Portable copy' }
function paneConnection() {
  const out = [h('h2', {}, 'Claude Code connection'), h('p', { class: 'lead' }, 'Claude Code runs a status line command after each update. Connecting points that command at this manager’s renderer. Every change is shown before it is made and backed up.')]
  if (!CONN) { out.push(h('p', { class: 'empty-note' }, 'Checking…')); return out }
  const c = CONN
  const [kind, title, text] = HEALTH[c.health] || ['muted', c.health, '']
  out.push(card('Status', null,
    h('div', { class: 'status-head' }, badge(kind, title), h('span', { class: 'muted' }, text)),
    issueList(c.issues.filter((i) => i.code !== 'third-party')),
    h('div', { class: 'row-inline', style: { marginTop: '10px' } }, ...connectionActions(c), btn('Check again', async () => { await refreshConnection({ version: true }); renderEditor() }, { cls: 'ghost' }))))
  out.push(card('Details', null, kv(
    ['Claude Code', c.claude.installed ? h('span', {}, 'Found', c.claude.version ? ` (version ${c.claude.version})` : '', h('br'), pathText(c.claude.path)) : h('span', {}, 'Not found. ', link('install-claude', 'Installation guide'))],
    ['Settings folder', h('span', {}, pathText(c.config.dir), ' ', badge('muted', { environment: 'from CLAUDE_CONFIG_DIR', preferences: 'chosen in Settings', default: 'default' }[c.config.source] || c.config.source))],
    ['settings.json', { ok: 'Readable', missing: 'Not created yet (created on connect)', invalid: 'Invalid JSON' }[c.config.settings]],
    ['Status line', { none: 'None', managed: 'This manager', 'third-party': `Another program (${c.statusLine.program || 'custom'})`, invalid: 'Unrecognised entry' }[c.statusLine.state]],
    ['Runtime', c.runtime ? `${{ managed: 'Bundled, per-user copy', system: 'Node.js installed on this computer', application: 'Inside the application folder' }[c.runtime.kind]}${c.runtime.version ? ' ' + c.runtime.version : ''}${c.runtime.verified === true ? ', verified' : ''}` : null],
    ['Permission hooks', c.hooks.permission ? 'On' : 'Off'],
    ['Tracked for restore', c.ledger.managed.length ? c.ledger.managed.join(', ') : 'Nothing'],
  )))
  out.push(card('Permission mode (optional)', 'off by default',
    h('p', {}, 'Claude Code does not pass the permission mode to status lines. Optional hooks record it when you send a prompt and when a turn ends, so it can lag after Shift+Tab until your next message. They add three hook entries to settings.json.'),
    h('div', { class: 'row-inline' }, c.hooks.permission ? badge('ok', 'Hooks on') : btn('Add permission hooks…', () => setPermissions(true), { disabled: c.statusLine.state !== 'managed' && c.health !== 'not-connected' && c.health !== 'third-party' }),
      c.hooks.permission ? h('span', { class: 'muted' }, 'Disconnect removes them.') : null)))
  out.push(card('Configuration folder', null,
    h('p', {}, 'Use a different folder if you run Claude Code with CLAUDE_CONFIG_DIR. ', c.config.source === 'environment' ? 'It is currently set by the CLAUDE_CONFIG_DIR environment variable, which takes precedence.' : ''),
    h('div', { class: 'row-inline' },
      h('input', { class: 'text', id: 'cfgDir', type: 'text', value: S.prefs.claudeConfigDir || '', placeholder: 'Default: ~/.claude', 'aria-label': 'Claude configuration folder', style: { flex: '1', minWidth: '240px' } }),
      btn('Use folder', () => changeConfigDir($('cfgDir').value.trim() || null), { disabled: c.config.source === 'environment' }),
      S.prefs.claudeConfigDir && c.config.source !== 'environment' ? btn('Use default', () => changeConfigDir(null), { cls: 'ghost' }) : null)))
  out.push(card('Command line', null, h('p', { class: 'muted' }, 'The same checks and actions are available in a terminal from the application folder:'),
    h('pre', { class: 'cli' }, 'node setup.js status\nnode setup.js connect [--permissions] [--replace]\nnode setup.js repair\nnode setup.js disconnect'), link('statusline-docs', 'Claude Code status line documentation')))
  return out
}
function paneBackups() {
  const out = [h('h2', {}, 'Backups & recovery'), h('p', { class: 'lead' }, 'Every Apply keeps a restore point, and every change to Claude Code settings first saves a copy of settings.json.')]
  const box = h('div', {}, h('p', { class: 'empty-note' }, 'Loading…'))
  out.push(box)
  api('/api/backups').then((b) => {
    const when = (t) => new Date(t).toLocaleString()
    box.replaceChildren(
      card('Restore points', 'appearance files',
        b.history.length ? h('ul', { class: 'list' }, ...b.history.slice(0, 30).map((x) => h('li', {}, h('span', {}, h('b', {}, x.name || 'Unnamed'), ' ', h('span', { class: 'muted' }, `${x.reason || 'apply'} · ${when(x.at)}`)),
          btn('Restore', async () => {
            const ok = await confirmBox({ title: 'Return to this restore point?', body: [h('p', {}, 'The status line configuration, Claude Code theme and terminal profile go back to how they were. Your current files are kept as a new restore point.')], ok: 'Restore' })
            if (!ok) return
            try { const r = await api('/api/history/restore', { id: x.id, confirm: true }); S = r.state; const c = S.active || S.presets[0].config; appliedJSON = S.active ? JSON.stringify(c) : ''; loadConfig(c); toast('Restored.') } catch (e) { toast(e.message, 'err') }
          }, { cls: 'small' })))) : h('p', { class: 'empty-note' }, 'No restore points yet. One is created each time you press Apply.')),
      card('Settings backups', 'settings.json and managed files',
        h('p', { class: 'muted' }, 'Copies are kept in the backups folder. To restore one by hand, close Claude Code and copy it back over the original.'),
        b.backups.length ? h('ul', { class: 'list' }, ...b.backups.slice(0, 20).map((x) => h('li', {}, h('span', {}, h('code', {}, x.kind === 'manual' ? `${x.name}/` : x.of), ' ', h('span', { class: 'muted' }, `${x.kind} · ${when(x.at)}`))))) : h('p', { class: 'empty-note' }, 'None yet.'),
        h('div', { class: 'row-inline' },
          btn('Back up now', async () => { try { const r = await api('/api/backups/create', {}); toast(`Backed up ${r.copied} files.`); renderEditor() } catch (e) { toast(e.message, 'err') } }),
          btn('Open backups folder', () => api('/api/reveal', { what: 'backups' }).catch((e) => toast(e.message, 'err')), { cls: 'ghost' }))),
      card('Status line engine', null,
        kv(['Current', engineText(b.engine)], ['Previous build', engineText(b.previous)]),
        h('p', { class: 'muted' }, 'The engine is the copy of the renderer Claude Code runs. Updates keep the previous build so you can switch back.'),
        b.previous.state === 'ok' && !S.app.engineRunning ? btn('Switch to previous build…', async () => {
          const ok = await confirmBox({ title: 'Switch engine builds?', body: [h('p', {}, `Swaps the current engine (${b.engine.version}) with the previous one (${b.previous.version}). You can switch back the same way.`)], ok: 'Switch' })
          if (!ok) return
          try { await api('/api/engine/rollback', { confirm: true }); toast('Switched.'); refreshConnection(); renderEditor() } catch (e) { toast(e.message, 'err') }
        }) : null),
      card('Remove everything the manager configured', null,
        h('p', {}, 'Restores the Claude Code theme, status line and hooks recorded before the manager changed them, removes the Windows Terminal profile it added, and keeps your saved themes and backups. Settings edited by other tools since are left alone.'),
        btn('Restore original settings…', async () => {
          const ok = await confirmBox({ title: 'Restore original settings?', body: [h('p', {}, 'The appearance you applied stops being used. Saved themes stay in My themes so you can apply them again later.')], ok: 'Restore originals', danger: true })
          if (!ok) return
          try { const r = await api('/api/restore-all', { confirm: true }); S = r.state; CONN = r.connection; updateConnPill(); appliedJSON = ''; updateStatus(); renderEditor(); toast('Original settings restored.') } catch (e) { toast(e.message, 'err') }
        }, { cls: 'danger' })),
    )
  }).catch((e) => box.replaceChildren(h('p', { class: 'empty-note' }, e.message)))
  return out
}
const engineText = (e) => ({ ok: 'Installed', missing: 'Not installed yet', modified: 'Modified — preserve for manual review' }[e.state] || e.state) + (e.version ? ` · ${e.version}` : '')
let updateInfo = null, updatePoll = null
function paneSettings() {
  const out = [h('h2', {}, 'Settings')]
  const pref = (key, label, desc) => h('label', { class: 'check setting' }, h('span', { class: 'switch' }, h('input', { type: 'checkbox', checked: S.prefs[key], onchange: async (e) => { try { S = (await api('/api/prefs', { [key]: e.target.checked })).state; toast('Saved.') } catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'err') } } }), h('i')), h('span', {}, h('b', {}, label), h('br'), h('span', { class: 'muted' }, desc)))
  const upd = h('div', { id: 'updBox' })
  out.push(card('Updates', null,
    pref('updateCheck', 'Check for updates once a day', 'Contacts GitHub when the manager opens, at most daily. Nothing is downloaded without your confirmation. Off by default.'),
    h('div', { class: 'row-inline', style: { marginTop: '10px' } }, btn('Check now', checkUpdate), link('releases', 'Release notes')), upd))
  renderUpdate(upd)
  out.push(card('Guide', null, h('p', { class: 'muted' }, 'The first-run guide explains the main steps again.'), btn('Show the guide', () => onboarding(true))))
  out.push(card('Data locations', null, kv(['Appearance data', pathText(S.paths.config.replace(/[\\/][^\\/]+$/, ''))], ['Application data', pathText(S.paths.appHome)]),
    h('div', { class: 'row-inline' }, btn('Open data folder', () => api('/api/reveal', { what: 'data' }).catch((e) => toast(e.message, 'err')), { cls: 'ghost' }), btn('Open application data', () => api('/api/reveal', { what: 'appHome' }).catch((e) => toast(e.message, 'err')), { cls: 'ghost' }))))
  return out
}
async function checkUpdate() {
  try { updateInfo = await api('/api/update/check', {}); S.updateAvailable = updateInfo.newer ? updateInfo.latest : null } catch (e) { updateInfo = { error: e.message } }
  const box = $('updBox'); if (box) renderUpdate(box)
}
function renderUpdate(box) {
  if (!updateInfo) return box.replaceChildren()
  if (updateInfo.error) return box.replaceChildren(h('p', { class: 'note err' }, updateInfo.error))
  if (!updateInfo.newer) return box.replaceChildren(h('p', { class: 'note' }, `You have the latest version (${updateInfo.current}).`))
  const notes = h('pre', { class: 'notes' }, updateInfo.notes || 'No release notes.')
  const kids = [h('p', {}, badge('warn', `Version ${updateInfo.latest} is available`), ` You have ${updateInfo.current}.`), notes]
  if (!updateInfo.asset) kids.push(h('p', { class: 'note' }, 'There is no download for this installation type. Use the release page.'), link('releases', 'Open releases'))
  else if (!updateInfo.checksum) kids.push(h('p', { class: 'note warn' }, 'The release lists no checksum for this download, so it cannot be verified here. Use the release page.'), link('releases', 'Open releases'))
  else kids.push(h('p', { class: 'muted' }, `${updateInfo.asset.name} (${(updateInfo.asset.size / 1048576).toFixed(1)} MB). The download is checked against the SHA-256 checksum published with the release. A checksum detects damaged or altered downloads, but the release files are not code-signed, so it does not prove who published them.`),
    h('div', { class: 'row-inline' }, btn('Download', startDownload, { cls: 'primary' }), h('span', { id: 'updProgress', class: 'muted' })))
  box.replaceChildren(...kids)
}
async function startDownload() {
  try { await api('/api/update/download', {}) } catch (e) { return toast(e.message, 'err') }
  clearInterval(updatePoll)
  updatePoll = setInterval(async () => {
    let p
    try { p = await api('/api/update/progress') } catch { return }
    const el = $('updProgress')
    if (el && p.progress) el.textContent = `${Math.round(100 * p.progress.received / Math.max(1, p.progress.total))}%`
    if (p.busy) return
    clearInterval(updatePoll)
    if (p.error) return toast(p.error, 'err')
    const install = S.app.distribution === 'windows-installer'
    const ok = await confirmBox({ title: install ? 'Run the installer?' : 'Open the download?', body: [h('p', {}, `${p.file} was downloaded and matches its published checksum.`), h('p', { class: 'note' }, install ? 'The manager closes and the installer starts. Windows may show a SmartScreen warning because the installer is not code-signed.' : 'The file opens in your system’s installer or file manager.')], ok: install ? 'Close and install' : 'Open' })
    if (!ok) return toast('The download is kept in the updates folder.')
    try { const r = await api('/api/update/open', { confirm: true }); toast(r.message) } catch (e) { toast(e.message, 'err') }
  }, 700)
}
async function copyDiagnostics() {
  try {
    const d = await api('/api/diagnostics')
    try { await navigator.clipboard.writeText(d.text); toast('Diagnostics copied. They contain no settings contents, tokens or session data.') }
    catch { await confirmBox({ title: 'Diagnostics', body: [h('textarea', { class: 'diag', readonly: true, rows: 14 }, d.text)], ok: 'Close' }) }
  } catch (e) { toast(e.message, 'err') }
}

// ── first-run guide ──
async function onboarding(force = false) {
  if (!force && S.prefs.onboarded) return
  if (!CONN && !await refreshConnection()) return
  const steps = [
    () => [h('h3', {}, 'Welcome'), h('p', {}, 'This app designs the Claude Code status line, Claude Code colour theme and an optional Windows Terminal profile, with a live preview.'),
      h('p', {}, 'Nothing on your computer changes until you press Apply (appearance files) or Connect (Claude Code settings). Both can be undone.'),
      h('p', { class: 'note' }, 'Not affiliated with or endorsed by Anthropic.')],
    () => [h('h3', {}, 'Claude Code'), CONN.claude.installed ? h('p', {}, badge('ok', 'Found'), ' Claude Code is installed.') : h('p', {}, badge('muted', 'Not found'), ' You can still design and preview. ', link('install-claude', 'Install Claude Code')),
      kv(['Settings folder', pathText(CONN.config.dir)], ['Current status line', { none: 'None', managed: 'This manager', 'third-party': 'Another program', invalid: 'Unrecognised' }[CONN.statusLine.state]]),
      h('p', { class: 'muted' }, 'If you use CLAUDE_CONFIG_DIR, choose that folder later under Connection.')],
    () => [h('h3', {}, 'Pick a starting point'), h('p', { class: 'muted' }, 'You can change everything afterwards.'),
      h('div', { class: 'ob-presets' }, ...S.presets.slice(0, 6).map((p) => h('button', { type: 'button', class: `bar-style ${cfg.name === p.config.name ? 'on' : ''}`, onclick: (e) => { loadConfig(p.config); e.currentTarget.parentNode.querySelectorAll('.on').forEach((n) => n.classList.remove('on')); e.currentTarget.classList.add('on') } }, h('b', {}, p.name), h('small', {}, p.description))))],
    () => [h('h3', {}, 'Connect Claude Code'),
      h('p', {}, CONN.statusLine.state === 'managed' ? 'Claude Code already uses this manager’s status line.' : 'Connecting adds a status line entry to Claude Code’s settings.json. You will see exactly what changes before anything is written.'),
      CONN.statusLine.state === 'third-party' ? h('p', { class: 'note warn' }, 'Another status line is configured. Connecting would replace it after a backup; disconnecting restores it.') : null,
      h('p', { class: 'muted' }, 'You can also skip this and use preview mode.')],
  ]
  let i = 0
  const d = h('dialog', { class: 'wide onboarding', 'aria-labelledby': 'obTitle' })
  const body = h('div', { class: 'ob-body' })
  const dots = h('div', { class: 'ob-dots', 'aria-hidden': 'true' })
  const back = h('button', { class: 'btn ghost', type: 'button' }, 'Back')
  const next = h('button', { class: 'btn primary', type: 'button' }, 'Next')
  const skip = h('button', { class: 'btn ghost', type: 'button' }, 'Skip guide')
  const finish = async (connect) => {
    d.close()
    try { S = (await api('/api/prefs', { onboarded: true })).state } catch { /* shown again next time */ }
    if (connect) await doConnect({ from: 'overview' })
    tab = 'overview'; renderTabs(); renderEditor()
  }
  const draw = () => {
    body.replaceChildren(...steps[i]())
    body.firstChild.id = 'obTitle'
    dots.replaceChildren(...steps.map((_, k) => h('i', { class: k === i ? 'on' : '' })))
    back.disabled = i === 0
    const last = i === steps.length - 1
    next.textContent = last ? (CONN.statusLine.state === 'managed' || !CONN.claude.installed && CONN.statusLine.state === 'none' ? 'Finish' : 'Review and connect…') : 'Next'
    acts.replaceChildren(skip, h('div', { class: 'spacer' }), back, ...(last && next.textContent !== 'Finish' ? [h('button', { class: 'btn', type: 'button', onclick: () => finish(false) }, 'Use preview mode')] : []), next)
    next.focus()
  }
  const acts = h('div', { class: 'acts' })
  back.onclick = () => { i--; draw() }
  next.onclick = () => { if (i < steps.length - 1) { i++; draw() } else finish(next.textContent !== 'Finish') }
  skip.onclick = () => finish(false)
  d.append(body, dots, acts)
  d.addEventListener('cancel', (e) => { e.preventDefault(); finish(false) })
  d.addEventListener('close', () => d.remove())
  document.body.append(d)
  d.showModal()
  draw()
}
function go(id) { const changed = tab !== id; tab = id; renderTabs(); renderEditor(); if (changed) $('editor').scrollTop = 0; $('editor').focus({ preventScroll: true }) }
