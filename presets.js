'use strict'
// Built-in presets and the catalogue of customisable Claude Code theme tokens (from the official custom theme reference:
// https://code.claude.com/docs/en/terminal-config — "Create a custom theme").

const THEME_TOKENS = [
  { group: 'Text and accent', tokens: [
    ['claude', 'Claude accent — spinner, assistant label'], ['claudeShimmer', 'Claude accent shimmer'],
    ['text', 'Default text'], ['inverseText', 'Text on coloured badges'], ['inactive', 'Hints, timestamps, disabled'],
    ['inactiveShimmer', 'Hint shimmer'], ['subtle', 'Faint borders, dividers, symbols'], ['suggestion', 'Autocomplete / picker highlight'],
    ['permission', 'Permission prompt border'], ['permissionShimmer', 'Permission shimmer'], ['remember', 'Memory / CLAUDE.md indicators'],
  ] },
  { group: 'Status', tokens: [
    ['success', 'Success'], ['error', 'Error'], ['warning', 'Warning and auto mode indicator'], ['warningShimmer', 'Warning shimmer'], ['merged', 'Merged PR'],
  ] },
  { group: 'Prompt box and modes', tokens: [
    ['promptBorder', 'Prompt box border'], ['promptBorderShimmer', 'Prompt border shimmer'], ['planMode', 'Plan mode'],
    ['autoAccept', 'Accept-edits mode'], ['bashBorder', 'Shell (!) mode border'], ['ide', 'IDE connection'],
    ['fastMode', 'Fast mode'], ['fastModeShimmer', 'Fast mode shimmer'], ['effortUltra', 'Ultracode tag'],
  ] },
  { group: 'Messages', tokens: [
    ['userMessageBackground', 'Your message background'], ['userMessageBackgroundHover', 'Your message hover (fullscreen)'],
    ['bashMessageBackgroundColor', 'Shell (!) entries'], ['memoryBackgroundColor', 'Memory (#) entries'],
    ['selectionBg', 'Mouse selection (fullscreen)'], ['composerSidebarBackground', 'Side panel (fullscreen)'],
    ['briefLabelYou', 'Speaker label: you'], ['briefLabelClaude', 'Speaker label: Claude'],
  ] },
  { group: 'Diffs', tokens: [
    ['diffAdded', 'Added line'], ['diffRemoved', 'Removed line'], ['diffAddedDimmed', 'Added (rejected edit)'],
    ['diffRemovedDimmed', 'Removed (rejected edit)'], ['diffAddedWord', 'Added word'], ['diffRemovedWord', 'Removed word'],
  ] },
  { group: 'Usage meter', tokens: [['rate_limit_fill', 'Usage meter fill'], ['rate_limit_empty', 'Usage meter track']] },
  { group: 'Subagents', tokens: ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'].map((c) => [`${c}_FOR_SUBAGENTS_ONLY`, `Subagent ${c}`]) },
  { group: 'Ultrathink rainbow', tokens: ['red', 'orange', 'yellow', 'green', 'blue', 'indigo', 'violet'].flatMap((c) => [[`rainbow_${c}`, `Rainbow ${c}`], [`rainbow_${c}_shimmer`, `Rainbow ${c} shimmer`]]) },
]
const TOKEN_NAMES = new Set(THEME_TOKENS.flatMap((g) => g.tokens.map((t) => t[0])))
const THEME_BASES = ['dark', 'light', 'dark-daltonized', 'light-daltonized', 'dark-ansi', 'light-ansi']

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightPurple', 'brightCyan', 'brightWhite']

const clone = (o) => JSON.parse(JSON.stringify(o))

/** palette → full theme token overrides */
function themeFrom(p, base) {
  return {
    base,
    overrides: {
      claude: p.pink, claudeShimmer: p.pinkSoft, text: p.text, inverseText: p.inverse, inactive: p.dim, inactiveShimmer: p.dimSoft,
      subtle: p.subtle, suggestion: p.cyan, permission: p.violet, permissionShimmer: p.violetSoft, remember: p.amber,
      success: p.lime, error: p.red, warning: p.amber, warningShimmer: p.amberSoft, merged: p.violet,
      promptBorder: p.border, promptBorderShimmer: p.dim, planMode: p.cyan, autoAccept: p.pink, bashBorder: p.orange,
      ide: p.blue, fastMode: p.amber, fastModeShimmer: p.amberSoft,
      userMessageBackground: p.userBg, userMessageBackgroundHover: p.userBgHover, bashMessageBackgroundColor: p.bashBg,
      memoryBackgroundColor: p.memBg, selectionBg: p.selection, briefLabelYou: p.cyan, briefLabelClaude: p.pink,
      diffAdded: p.diffAdd, diffRemoved: p.diffDel, diffAddedDimmed: p.diffAddDim, diffRemovedDimmed: p.diffDelDim,
      diffAddedWord: p.diffAddWord, diffRemovedWord: p.diffDelWord,
      rate_limit_fill: p.lime, rate_limit_empty: p.track,
      red_FOR_SUBAGENTS_ONLY: p.red, orange_FOR_SUBAGENTS_ONLY: p.orange, yellow_FOR_SUBAGENTS_ONLY: p.amber, green_FOR_SUBAGENTS_ONLY: p.lime,
      cyan_FOR_SUBAGENTS_ONLY: p.cyan, blue_FOR_SUBAGENTS_ONLY: p.blue, purple_FOR_SUBAGENTS_ONLY: p.violet, pink_FOR_SUBAGENTS_ONLY: p.pink,
    },
  }
}
/** palette → status line colours */
function statusColours(p) {
  return {
    model: p.lime, effort: p.violet, thinking_on: p.pink, thinking_off: p.dim, permission: p.amber, fast: p.amber,
    project: p.cyan, cwd: p.amber, session: p.text, version: p.dim, agent: p.violet, worktree: p.cyan, style: p.blue, vim: p.lime, pr: p.blue,
    git_branch: p.violet, git_clean: p.lime, git_dirty: p.orange, lines_added: p.lime, lines_removed: p.red,
    label_context: p.violet, label_five_hour: p.cyan, label_weekly: p.pink, label_spend: p.amber,
    label_tokens: p.cyan, label_cost: p.amber, label_time: p.violet, label_api: p.blue, label_cache: p.cyan,
    value: p.text, value_strong: p.text, dim: p.dim, separator: p.dim, rule: p.rule, warning: p.amber, warning_text: p.orange,
  }
}
function terminalFrom(p, t) {
  return Object.assign({
    enabled: true, profileName: 'Claude Appearance', startingDirectory: '%USERPROFILE%',
    fontFace: process.platform === 'darwin' ? 'Menlo' : process.platform === 'win32' ? 'Cascadia Mono' : 'DejaVu Sans Mono', fontSize: 12, fontWeight: 'normal', cellHeight: 1.2, cellWidth: 0.6,
    padding: 8, cursorShape: 'bar', intenseTextStyle: 'bold', opacity: 100,
    scheme: {
      background: p.bg, foreground: p.text, cursorColor: p.lime, selectionBackground: p.selection,
      black: p.ansiBlack, red: p.red, green: p.lime, yellow: p.amber, blue: p.blue, purple: p.violet, cyan: p.cyan, white: p.text,
      brightBlack: p.dim, brightRed: p.redSoft, brightGreen: p.limeSoft, brightYellow: p.amberSoft, brightBlue: p.blueSoft,
      brightPurple: p.violetSoft, brightCyan: p.cyanSoft, brightWhite: p.white,
    },
  }, t || {})
}

const PALETTES = {
  codexDark: {
    bg: '#101011', text: '#dadade', white: '#ffffff', inverse: '#0c0c10', dim: '#868a96', dimSoft: '#a9adb8', subtle: '#3a3c46', border: '#343641', rule: '#343641', track: '#30323b',
    lime: '#b3ed35', limeSoft: '#ccf56b', violet: '#bfa3ff', violetSoft: '#d6c4ff', pink: '#ee76d6', pinkSoft: '#f6a8e6', amber: '#f6c65e', amberSoft: '#ffd98a',
    cyan: '#56d6ee', cyanSoft: '#8ae6f5', blue: '#7aa2ff', blueSoft: '#a3bfff', orange: '#ff9e40', red: '#ff5f7e', redSoft: '#ff8fa5', ansiBlack: '#1c1d22',
    userBg: '#24252b', userBgHover: '#2c2d34', bashBg: '#2b2418', memBg: '#2a2716', selection: '#3d3566',
    diffAdd: '#173a22', diffDel: '#4a1622', diffAddDim: '#13261a', diffDelDim: '#2c1319', diffAddWord: '#2f7a43', diffDelWord: '#8a2a40',
  },
  codexLight: {
    bg: '#fafafa', text: '#1f2328', white: '#0f1115', inverse: '#ffffff', dim: '#6b7280', dimSoft: '#4b5563', subtle: '#d4d7de', border: '#cfd3db', rule: '#d8dbe2', track: '#e3e6ec',
    lime: '#4d7c0f', limeSoft: '#65a30d', violet: '#7c3aed', violetSoft: '#8b5cf6', pink: '#c026a3', pinkSoft: '#db2777', amber: '#b45309', amberSoft: '#d97706',
    cyan: '#0e7490', cyanSoft: '#0891b2', blue: '#2563eb', blueSoft: '#3b82f6', orange: '#c2410c', red: '#dc2626', redSoft: '#ef4444', ansiBlack: '#1f2328',
    userBg: '#eceef3', userBgHover: '#e4e7ee', bashBg: '#fbf1e3', memBg: '#fbf6dc', selection: '#d9d2fb',
    diffAdd: '#dcf5e0', diffDel: '#fde0e3', diffAddDim: '#eef8ef', diffDelDim: '#fbeff0', diffAddWord: '#a7e3b2', diffDelWord: '#f5b3bc',
  },
  claudeClassic: {
    bg: '#1a1915', text: '#ece9e1', white: '#ffffff', inverse: '#141310', dim: '#99958a', dimSoft: '#b5b1a6', subtle: '#3d3a33', border: '#4a463d', rule: '#3a3731', track: '#35322c',
    lime: '#8fbf6b', limeSoft: '#a9d389', violet: '#b4a3e0', violetSoft: '#cbbff0', pink: '#d97757', pinkSoft: '#e9a088', amber: '#e3b35c', amberSoft: '#efcb88',
    cyan: '#79b8c9', cyanSoft: '#a0d0dc', blue: '#8aa7d6', blueSoft: '#adc2e6', orange: '#e08a55', red: '#e06c6c', redSoft: '#eb9393', ansiBlack: '#24221d',
    userBg: '#2a2822', userBgHover: '#33302a', bashBg: '#30271c', memBg: '#2e2b1c', selection: '#4a3f35',
    diffAdd: '#22381f', diffDel: '#442220', diffAddDim: '#1c2a1a', diffDelDim: '#2e1c1b', diffAddWord: '#3c6b35', diffDelWord: '#7d3633',
  },
  midnight: {
    bg: '#0b0e1a', text: '#d8def0', white: '#ffffff', inverse: '#0b0e1a', dim: '#7d86a6', dimSoft: '#a1a9c6', subtle: '#2a3150', border: '#2f375a', rule: '#262d4a', track: '#232a45',
    lime: '#5ef3b6', limeSoft: '#8cf7cc', violet: '#a78bfa', violetSoft: '#c4b5fd', pink: '#f472b6', pinkSoft: '#f9a8d4', amber: '#fbbf24', amberSoft: '#fcd34d',
    cyan: '#38bdf8', cyanSoft: '#7dd3fc', blue: '#818cf8', blueSoft: '#a5b4fc', orange: '#fb923c', red: '#fb7185', redSoft: '#fda4af', ansiBlack: '#151a2e',
    userBg: '#1a1f38', userBgHover: '#222844', bashBg: '#2a2236', memBg: '#262a20', selection: '#33306a',
    diffAdd: '#0f3a2c', diffDel: '#45162a', diffAddDim: '#0d2a21', diffDelDim: '#2c1220', diffAddWord: '#1d6e53', diffDelWord: '#8a2648',
  },
  highContrast: {
    bg: '#000000', text: '#ffffff', white: '#ffffff', inverse: '#000000', dim: '#b8b8b8', dimSoft: '#d0d0d0', subtle: '#5a5a5a', border: '#8a8a8a', rule: '#6a6a6a', track: '#3a3a3a',
    lime: '#7dff2a', limeSoft: '#a6ff6b', violet: '#c9a6ff', violetSoft: '#dcc6ff', pink: '#ff6ee7', pinkSoft: '#ff9ef0', amber: '#ffd400', amberSoft: '#ffe45c',
    cyan: '#2ee8ff', cyanSoft: '#7cf1ff', blue: '#5c9dff', blueSoft: '#8fbcff', orange: '#ff9a1f', red: '#ff4d5e', redSoft: '#ff8590', ansiBlack: '#000000',
    userBg: '#1e1e1e', userBgHover: '#2a2a2a', bashBg: '#2a2010', memBg: '#262410', selection: '#4b3aa0',
    diffAdd: '#0f4d1a', diffDel: '#5c0f1a', diffAddDim: '#0a2e10', diffDelDim: '#3a0a10', diffAddWord: '#1f8f33', diffDelWord: '#b31f35',
  },
}

function buildPresets(DEFAULT_CONFIG) {
  const baseSL = DEFAULT_CONFIG.statusline
  const mk = (id, name, description, paletteKey, base, slTweak, termTweak) => {
    const p = PALETTES[paletteKey]
    const statusline = clone(baseSL)
    statusline.colors = statusColours(p)
    statusline.bar.colors = [p.lime, p.amber, p.orange, p.red]
    statusline.bar.track = p.track
    if (slTweak) slTweak(statusline)
    return { id, name, description, builtin: true, config: { version: 1, name, statusline, theme: themeFrom(p, base), terminal: terminalFrom(p, termTweak) } }
  }
  const codex = mk('codex', 'Codex', 'Default. Horizontal: one information row, meters side by side, segmented bars — about 5 lines.', 'codexDark', 'dark')
  // the reference colours are exact for the dark Codex preset
  codex.config.statusline = clone(baseSL)
  const tall = mk('codex-tall', 'Codex Tall', 'The earlier vertical design: two identity rows, stacked meters, activity row.', 'codexDark', 'dark', (s) => {
    s.rows = [
      { id: 'identity', kind: 'inline', sep: '·', divider: false, items: [{ id: 'model' }, { id: 'effort' }, { id: 'thinking' }, { id: 'permission' }, { id: 'fast' }] },
      { id: 'place', kind: 'inline', sep: '·', divider: true, items: [{ id: 'project', sepAfter: '/' }, { id: 'session' }, { id: 'version' }] },
      { id: 'meters', kind: 'meters', layout: 'stacked', divider: true, items: [{ id: 'context' }, { id: 'five_hour' }, { id: 'weekly' }, { id: 'spend' }] },
      { id: 'activity', kind: 'inline', sep: '│', gap: 3, divider: false, items: [{ id: 'tokens' }, { id: 'cost' }, { id: 'duration' }, { id: 'warnings' }] },
    ]
    s.bar.style = 'block'; s.meters.labelGap = 4; s.meters.columnGap = 4
  })
  tall.config.statusline.colors = clone(baseSL.colors)
  tall.config.statusline.bar.colors = baseSL.bar.colors.slice()
  tall.config.statusline.bar.track = baseSL.bar.track
  return [
    codex,
    tall,
    mk('codex-light', 'Codex Light', 'The Codex layout on a light background with deeper accents.', 'codexLight', 'light', null, { cursorShape: 'bar' }),
    mk('claude-classic', 'Claude Classic', "Warm paper-dark tones with Claude's clay accent.", 'claudeClassic', 'dark', (s) => { s.bar.style = 'smooth' }),
    mk('midnight', 'Midnight Neon', 'Deep navy with mint, violet and sky accents; thin line bars.', 'midnight', 'dark', (s) => { s.bar.style = 'line' }),
    mk('high-contrast', 'High Contrast', 'Pure black, maximum legibility, bold everything.', 'highContrast', 'dark', (s) => { s.bar.style = 'shade' }, { fontWeight: 'semi-bold', intenseTextStyle: 'all' }),
    mk('compact', 'Compact', 'Codex colours in two lines: no dividers, no meter details — for small terminals.', 'codexDark', 'dark', (s) => {
      s.rules.top = false; s.rules.bottom = false
      s.rows[0].divider = false
      s.rows[0].gap = 1; s.rows[0].majorGap = 2
      s.bar.width = 10; s.meters.labelGap = 1; s.meters.columnGap = 2; s.meters.showDetail = false
    }),
  ]
}

module.exports = { THEME_TOKENS, TOKEN_NAMES, THEME_BASES, ANSI, buildPresets }
