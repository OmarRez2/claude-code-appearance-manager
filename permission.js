#!/usr/bin/env node
// Records the session's permission mode for the status line, which receives no permission-mode field.
'use strict'
const {CACHE_DIR,writeAtomic} = require('./storage')
const path = require('path')

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (c) => { raw += c })
process.stdin.on('end', () => {
  try {
    const d = JSON.parse(raw)
    const mode = d && d.permission_mode
    const sid = d && d.session_id
    if (typeof mode === 'string' && /^[A-Za-z-]{1,40}$/.test(mode) && typeof sid === 'string' && /^[\w-]{1,80}$/.test(sid)) {
      writeAtomic(path.join(CACHE_DIR, `perm-${sid}.json`),JSON.stringify({mode,t:Date.now()}))
    }
  } catch { /* optional: the status line simply omits the mode */ }
  process.exit(0)
})
