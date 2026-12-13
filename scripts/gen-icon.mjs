/**
 * Generates a crisp 256x256 PNG and valid Windows ICO (embedded 256x256 PNG)
 * for JShell's MSI installer, desktop shortcut, and taskbar icon.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const buildDir = path.resolve(__dirname, '../build')
fs.mkdirSync(buildDir, { recursive: true })

const SIZE = 256

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

// Render sleek rounded-square dark blue/cyan JShell icon with crisp ">_" + "J" motif
const rgba = Buffer.alloc(SIZE * SIZE * 4)
const pad = 12
const radius = 54

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r
  const qy = Math.abs(py) - by + r
  const len = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  return len + Math.min(Math.max(qx, qy), 0) - r
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax
  const pay = py - ay
  const bax = bx - ax
  const bay = by - ay
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)))
  return Math.hypot(pax - bax * h, pay - bay * h)
}

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const cx = x - SIZE / 2
    const cy = y - SIZE / 2
    const boxDist = sdRoundedBox(cx, cy, SIZE / 2 - pad, SIZE / 2 - pad, radius)
    const idx = (y * SIZE + x) * 4

    if (boxDist > 1.2) {
      rgba[idx + 3] = 0
      continue
    }

    const alpha = Math.max(0, Math.min(1, 0.5 - boxDist))
    // Diagonal deep-slate to electric-blue gradient
    const t = Math.max(0, Math.min(1, (x + y) / (SIZE * 2)))
    let r = Math.round(18 + t * 22)
    let g = Math.round(28 + t * 88)
    let b = Math.round(52 + t * 172)

    // Subtle inner rim highlight
    if (boxDist > -4.5 && boxDist < -1.0) {
      r = Math.min(255, r + 42)
      g = Math.min(255, g + 68)
      b = Math.min(255, b + 96)
    }

    // Crisp ">" chevron on left + "_" cursor bar on right (terminal emblem)
    const d1 = sdSegment(x, y, 66, 86, 122, 128)
    const d2 = sdSegment(x, y, 122, 128, 66, 170)
    const d3 = sdSegment(x, y, 134, 166, 192, 166)
    const strokeDist = Math.min(d1, d2, d3) - 11.5

    if (strokeDist < 1.0) {
      const fgAlpha = Math.max(0, Math.min(1, 0.5 - strokeDist))
      const isBar = d3 < Math.min(d1, d2)
      const fr = isBar ? 56 : 244
      const fg = isBar ? 189 : 248
      const fb = isBar ? 248 : 255
      r = Math.round(r * (1 - fgAlpha) + fr * fgAlpha)
      g = Math.round(g * (1 - fgAlpha) + fg * fgAlpha)
      b = Math.round(b * (1 - fgAlpha) + fb * fgAlpha)
    }

    rgba[idx] = r
    rgba[idx + 1] = g
    rgba[idx + 2] = b
    rgba[idx + 3] = Math.round(alpha * 255)
  }
}

const pngBuf = encodePng(SIZE, SIZE, rgba)
fs.writeFileSync(path.join(buildDir, 'icon.png'), pngBuf)

// Wrap 256x256 PNG into a standard Windows Vista+ ICO container
const icoHeader = Buffer.alloc(6 + 16)
icoHeader.writeUInt16LE(0, 0) // reserved
icoHeader.writeUInt16LE(1, 2) // type: icon
icoHeader.writeUInt16LE(1, 4) // count: 1
icoHeader[6] = 0 // width 256 -> 0
icoHeader[7] = 0 // height 256 -> 0
icoHeader[8] = 0 // color count
icoHeader[9] = 0 // reserved
icoHeader.writeUInt16LE(1, 10) // planes
icoHeader.writeUInt16LE(32, 12) // bit count
icoHeader.writeUInt32LE(pngBuf.length, 14) // image size
icoHeader.writeUInt32LE(22, 18) // offset

fs.writeFileSync(path.join(buildDir, 'icon.ico'), Buffer.concat([icoHeader, pngBuf]))
console.log('[jshell] Generated build/icon.png and build/icon.ico successfully.')
