'use strict'
// Draws the app icon (no dependencies): public/icon.png (256 px) and icon.ico (16, 32, 48, 256 px, PNG-encoded).
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const BG1 = hex('#22242c'), BG2 = hex('#0e0f12'), TRACK = hex('#30323b')
const LIME = hex('#b3ed35'), VIOLET = hex('#bfa3ff'), PINK = hex('#ee76d6'), CYAN = hex('#56d6ee'), EDGE = hex('#3a3d48')

function inRound(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}
/** colour of a point in unit coordinates, or null (transparent) */
function shade(x, y) {
  if (!inRound(x, y, 0.02, 0.02, 0.98, 0.98, 0.22)) return null
  let c = BG1.map((v, i) => Math.round(v + (BG2[i] - v) * y))
  if (!inRound(x, y, 0.035, 0.035, 0.965, 0.965, 0.205)) c = EDGE
  if (Math.abs(x - 0.27) + Math.abs(y - 0.31) <= 0.115) return LIME // diamond
  if (inRound(x, y, 0.45, 0.255, 0.82, 0.365, 0.055)) return VIOLET // title bar
  const bars = [[0.52, 0.66, LIME], [0.66, 0.46, CYAN], [0.80, 0.32, PINK]]
  for (const [cy, fill, col] of bars) if (inRound(x, y, 0.18, cy - 0.04, 0.82, cy + 0.04, 0.04)) return x <= 0.18 + (0.82 - 0.18) * fill ? col : TRACK
  return c
}
function render(size) {
  const ss = 4, px = Buffer.alloc(size * size * 4)
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const c = shade((i + (sx + 0.5) / ss) / size, (j + (sy + 0.5) / ss) / size)
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++ }
    }
    const o = (j * size + i) * 4
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); px[o + 3] = Math.round((a / (ss * ss)) * 255) }
  }
  return px
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size) {
  const px = render(size)
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4) }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
const sizes = [16, 32, 48, 256]
const images = sizes.map(png)
const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
let offset = 6 + 16 * sizes.length
const dir = Buffer.concat(sizes.map((s, i) => {
  const e = Buffer.alloc(16)
  e[0] = s === 256 ? 0 : s; e[1] = s === 256 ? 0 : s; e[2] = 0; e[3] = 0
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(images[i].length, 8); e.writeUInt32LE(offset, 12)
  offset += images[i].length
  return e
}))
fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([head, dir, ...images]))
fs.writeFileSync(path.join(__dirname, 'public', 'icon.png'), images[3])
console.log('icon.ico and public/icon.png written')
