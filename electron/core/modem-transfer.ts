/**
 * Pure-TypeScript High-Performance XMODEM, YMODEM, and ZMODEM (rz/sz) Transfer Engine.
 *
 * Designed for:
 *   - Network / security device BootROM firmware flashing over Serial Console / Telnet (XMODEM-128/1K & YMODEM)
 *   - Jump-host / bastion / security appliance file transfer without SFTP (ZMODEM rz / sz)
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import type { RemoteSession } from './session-base'
import type { ModemTransferProgress } from '../../src/shared/types'

// Control bytes (X/YMODEM)
const SOH = 0x01
const STX = 0x02
const EOT = 0x04
const ACK = 0x06
const NAK = 0x15
const CAN = 0x18
const SUB = 0x1a // Padding byte (Ctrl-Z)
const CRC_REQ = 0x43 // 'C'

// ZMODEM constants
const ZPAD = 0x2a // '*'
const ZDLE = 0x18 // CAN
const ZBIN = 0x41 // 'A' (16-bit CRC binary header)
const ZHEX = 0x42 // 'B' (16-bit CRC hex header)
const ZCRCE = 0x68 // 'h' CRC next, frame ends, header follows
const ZCRCG = 0x69 // 'i' CRC next, frame continues nonstop
const ZCRCW = 0x6b // 'k' CRC next, ZACK expected, end of frame

const ZRQINIT = 0
const ZRINIT = 1
const ZFILE = 4
const ZSKIP = 5
const ZFIN = 8
const ZRPOS = 9
const ZDATA = 10
const ZEOF = 11

// Precomputed CRC-16/XMODEM (CCITT poly 0x1021) table
const CRC16_TABLE = new Uint16Array(256)
for (let i = 0; i < 256; i++) {
  let crc = i << 8
  for (let j = 0; j < 8; j++) {
    crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  CRC16_TABLE[i] = crc
}

export function crc16Xmodem(buf: Uint8Array): number {
  let crc = 0
  for (let i = 0; i < buf.length; i++) {
    crc = (((crc << 8) & 0xffff) ^ CRC16_TABLE[((crc >> 8) ^ buf[i]) & 0xff]) & 0xffff
  }
  return crc
}

function checksum8(buf: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < buf.length; i++) sum = (sum + buf[i]) & 0xff
  return sum
}

/** Async buffered byte reader attached to a RemoteSession via setRawInterceptor */
class ChannelByteReader {
  private queue: Buffer[] = []
  private queuedLen = 0
  private waiters: Array<{ need: number; resolve: (buf: Buffer) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }> = []
  private aborted = false

  push = (chunk: Buffer): void => {
    if (this.aborted || chunk.length === 0) return
    this.queue.push(chunk)
    this.queuedLen += chunk.length
    this.flush()
  }

  private take(n: number): Buffer {
    const out = Buffer.allocUnsafe(n)
    let off = 0
    while (off < n && this.queue.length > 0) {
      const head = this.queue[0]
      const takeLen = Math.min(n - off, head.length)
      head.copy(out, off, 0, takeLen)
      off += takeLen
      this.queuedLen -= takeLen
      if (takeLen === head.length) {
        this.queue.shift()
      } else {
        this.queue[0] = head.subarray(takeLen)
      }
    }
    return out
  }

  private flush(): void {
    while (this.waiters.length > 0 && this.queuedLen >= this.waiters[0].need) {
      const w = this.waiters.shift()!
      clearTimeout(w.timer)
      w.resolve(this.take(w.need))
    }
  }

  readBytes(count: number, timeoutMs = 10000): Promise<Buffer> {
    if (this.aborted) return Promise.reject(new Error('传输已取消'))
    if (this.queuedLen >= count) {
      return Promise.resolve(this.take(count))
    }
    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve)
        if (idx >= 0) this.waiters.splice(idx, 1)
        reject(new Error(`等待对端数据超时 (${timeoutMs}ms)`))
      }, timeoutMs)
      this.waiters.push({ need: count, resolve, reject, timer })
    })
  }

  async readByte(timeoutMs = 10000): Promise<number> {
    const b = await this.readBytes(1, timeoutMs)
    return b[0]
  }

  abort(reason = '传输已取消'): void {
    this.aborted = true
    const err = new Error(reason)
    while (this.waiters.length > 0) {
      const w = this.waiters.shift()!
      clearTimeout(w.timer)
      w.reject(err)
    }
  }
}

function buildXYBlock(blockNum: number, payload: Buffer, use1k: boolean, useCrc: boolean): Buffer {
  const blockSize = use1k ? 1024 : 128
  const padded = Buffer.alloc(blockSize, SUB)
  payload.copy(padded, 0, 0, Math.min(payload.length, blockSize))
  const header = Buffer.from([use1k ? STX : SOH, blockNum & 0xff, (255 - (blockNum & 0xff)) & 0xff])
  if (useCrc) {
    const crc = crc16Xmodem(padded)
    const tail = Buffer.from([(crc >> 8) & 0xff, crc & 0xff])
    return Buffer.concat([header, padded, tail])
  }
  return Buffer.concat([header, padded, Buffer.from([checksum8(padded)])])
}

function buildYmodemHeaderBlock(fileName: string, fileSize: number): Buffer {
  const payload = Buffer.alloc(128, 0)
  if (fileName) {
    const meta = Buffer.from(`${fileName}\0${fileSize}\0`, 'utf8')
    meta.copy(payload, 0, 0, Math.min(meta.length, 128))
  }
  const header = Buffer.from([SOH, 0x00, 0xff])
  const crc = crc16Xmodem(payload)
  return Buffer.concat([header, payload, Buffer.from([(crc >> 8) & 0xff, crc & 0xff])])
}

// ---------------- ZMODEM Helpers ----------------

function hexByte(v: number): string {
  return (v & 0xff).toString(16).padStart(2, '0')
}

export function encodeZmodemHexHeader(type: number, flags: [number, number, number, number] = [0, 0, 0, 0]): Buffer {
  const raw = Buffer.from([type, flags[0], flags[1], flags[2], flags[3]])
  const crc = crc16Xmodem(raw)
  const hex =
    hexByte(raw[0]) +
    hexByte(raw[1]) +
    hexByte(raw[2]) +
    hexByte(raw[3]) +
    hexByte(raw[4]) +
    hexByte((crc >> 8) & 0xff) +
    hexByte(crc & 0xff)
  return Buffer.from(`**\x18B${hex}\r\n\x11`, 'latin1')
}

export function encodeZmodemBinHeader(type: number, flags: [number, number, number, number] = [0, 0, 0, 0]): Buffer {
  const raw = Buffer.from([type, flags[0], flags[1], flags[2], flags[3]])
  const crc = crc16Xmodem(raw)
  const full = Buffer.concat([raw, Buffer.from([(crc >> 8) & 0xff, crc & 0xff])])
  return Buffer.concat([Buffer.from([ZPAD, ZDLE, ZBIN]), zdleEscape(full)])
}

export function zdleEscape(data: Uint8Array): Buffer {
  const out: number[] = []
  for (let i = 0; i < data.length; i++) {
    const b = data[i]
    if (
      b === ZDLE ||
      b === 0x10 ||
      b === 0x11 ||
      b === 0x13 ||
      b === 0x90 ||
      b === 0x91 ||
      b === 0x93
    ) {
      out.push(ZDLE, b ^ 0x40)
    } else {
      out.push(b)
    }
  }
  return Buffer.from(out)
}

export function encodeZmodemSubpacket(payload: Buffer, frameEnd: number): Buffer {
  const crcInput = Buffer.concat([payload, Buffer.from([frameEnd])])
  const crc = crc16Xmodem(crcInput)
  const crcBytes = Buffer.from([(crc >> 8) & 0xff, crc & 0xff])
  return Buffer.concat([zdleEscape(payload), Buffer.from([ZDLE, frameEnd]), zdleEscape(crcBytes)])
}

async function readZmodemHeader(reader: ChannelByteReader, timeoutMs = 15000): Promise<{
  type: number
  flags: [number, number, number, number]
}> {
  // Scan until ZPAD + ZDLE + (ZHEX | ZBIN)
  let sawZdle = false
  let hdrFormat = 0
  for (let guard = 0; guard < 4096; guard++) {
    const b = await reader.readByte(timeoutMs)
    if (b === ZDLE) {
      sawZdle = true
      continue
    }
    if (sawZdle && (b === ZHEX || b === ZBIN)) {
      hdrFormat = b
      break
    }
    sawZdle = false
  }
  if (!hdrFormat) throw new Error('未收到有效的 ZMODEM 帧头')

  if (hdrFormat === ZHEX) {
    const hexBuf = await reader.readBytes(14, timeoutMs)
    const hexStr = hexBuf.toString('ascii')
    const bytes = Buffer.alloc(7)
    for (let i = 0; i < 7; i++) {
      bytes[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16)
    }
    const calc = crc16Xmodem(bytes.subarray(0, 5))
    const recv = (bytes[5] << 8) | bytes[6]
    if (calc !== recv) throw new Error('ZMODEM 帧头 CRC16 校验失败')
    return { type: bytes[0], flags: [bytes[1], bytes[2], bytes[3], bytes[4]] }
  }

  // ZBIN16 (ZDLE-escaped 7 bytes)
  const raw: number[] = []
  while (raw.length < 7) {
    const b = await reader.readByte(timeoutMs)
    if (b === ZDLE) {
      const next = await reader.readByte(timeoutMs)
      raw.push(next ^ 0x40)
    } else {
      raw.push(b)
    }
  }
  const bytes = Buffer.from(raw)
  const calc = crc16Xmodem(bytes.subarray(0, 5))
  const recv = (bytes[5] << 8) | bytes[6]
  if (calc !== recv) throw new Error('ZMODEM 二进制帧头 CRC16 校验失败')
  return { type: bytes[0], flags: [bytes[1], bytes[2], bytes[3], bytes[4]] }
}

async function readZmodemSubpacket(reader: ChannelByteReader, timeoutMs = 15000): Promise<{
  data: Buffer
  frameEnd: number
}> {
  const payload: number[] = []
  let frameEnd = 0
  while (true) {
    const b = await reader.readByte(timeoutMs)
    if (b === ZDLE) {
      const next = await reader.readByte(timeoutMs)
      if (next === ZCRCE || next === ZCRCG || next === ZCRCW || next === 0x6a) {
        frameEnd = next
        break
      }
      payload.push(next ^ 0x40)
    } else {
      payload.push(b)
    }
  }
  // Read 2 ZDLE-escaped CRC bytes
  const crcBytes: number[] = []
  while (crcBytes.length < 2) {
    const b = await reader.readByte(timeoutMs)
    if (b === ZDLE) {
      const next = await reader.readByte(timeoutMs)
      crcBytes.push(next ^ 0x40)
    } else {
      crcBytes.push(b)
    }
  }
  const data = Buffer.from(payload)
  const calc = crc16Xmodem(Buffer.concat([data, Buffer.from([frameEnd])]))
  const recv = (crcBytes[0] << 8) | crcBytes[1]
  if (calc !== recv) {
    throw new Error('ZMODEM 数据子包 CRC16 校验失败')
  }
  return { data, frameEnd }
}

export class ModemTransferManager {
  private readonly activeReaders = new Map<string, ChannelByteReader>()
  private readonly onProgress: (progress: ModemTransferProgress) => void

  constructor(onProgress: (progress: ModemTransferProgress) => void) {
    this.onProgress = onProgress
  }

  cancel(tabId: string, session?: RemoteSession): void {
    const reader = this.activeReaders.get(tabId)
    if (reader) {
      reader.abort('用户取消了文件传输')
      this.activeReaders.delete(tabId)
    }
    if (session) {
      session.setRawInterceptor(null)
      // Send 5x CAN + 5x BS standard abort sequence
      session.writeRaw(Buffer.from([CAN, CAN, CAN, CAN, CAN, 8, 8, 8, 8, 8]))
    }
  }

  async sendFile(
    session: RemoteSession,
    protocol: 'xmodem' | 'ymodem' | 'zmodem',
    localPath: string,
    blockSize: 128 | 1024 = 1024
  ): Promise<{ ok: boolean; error?: string }> {
    const reader = new ChannelByteReader()
    this.activeReaders.set(session.tabId, reader)
    // Attach interceptor BEFORE async file read so early peer 'C'/ZRINIT bytes are never dropped
    session.setRawInterceptor(reader.push)

    const fileName = path.basename(localPath)
    let fileBuf: Buffer
    try {
      fileBuf = await fs.readFile(localPath)
    } catch (err) {
      this.activeReaders.delete(session.tabId)
      session.setRawInterceptor(null)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }

    const emit = (transferred: number, status: ModemTransferProgress['status'], error?: string) => {
      this.onProgress({
        tabId: session.tabId,
        protocol,
        direction: 'send',
        fileName,
        transferred,
        total: fileBuf.length,
        status,
        error
      })
    }

    try {
      session.trace('modem', `开始 ${protocol.toUpperCase()} 发送: ${fileName} (${fileBuf.length} B)`)
      emit(0, 'running')

      if (protocol === 'xmodem') {
        await this.runXmodemSend(session, reader, fileBuf, blockSize === 1024, (sent) =>
          emit(sent, 'running')
        )
      } else if (protocol === 'ymodem') {
        await this.runYmodemSend(session, reader, fileName, fileBuf, (sent) => emit(sent, 'running'))
      } else {
        await this.runZmodemSend(session, reader, fileName, fileBuf, (sent) => emit(sent, 'running'))
      }

      emit(fileBuf.length, 'completed')
      session.trace('modem', `${protocol.toUpperCase()} 发送完成: ${fileName}`)
      return { ok: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      emit(0, 'error', msg)
      session.trace('modem', `${protocol.toUpperCase()} 发送失败: ${msg}`)
      return { ok: false, error: msg }
    } finally {
      this.activeReaders.delete(session.tabId)
      session.setRawInterceptor(null)
    }
  }

  async receiveFile(
    session: RemoteSession,
    protocol: 'xmodem' | 'ymodem' | 'zmodem',
    savePathOrDir: string
  ): Promise<{ ok: boolean; savedPath?: string; error?: string }> {
    const reader = new ChannelByteReader()
    this.activeReaders.set(session.tabId, reader)
    session.setRawInterceptor(reader.push)

    let currentName = path.basename(savePathOrDir)
    let totalSize = 0
    const emit = (transferred: number, status: ModemTransferProgress['status'], error?: string) => {
      this.onProgress({
        tabId: session.tabId,
        protocol,
        direction: 'receive',
        fileName: currentName,
        transferred,
        total: totalSize,
        status,
        error
      })
    }

    try {
      session.trace('modem', `开始 ${protocol.toUpperCase()} 接收 → ${savePathOrDir}`)
      emit(0, 'running')

      let outBuf: Buffer
      let finalPath = savePathOrDir

      if (protocol === 'xmodem') {
        outBuf = await this.runXmodemReceive(session, reader, (got) => emit(got, 'running'))
      } else if (protocol === 'ymodem') {
        const res = await this.runYmodemReceive(session, reader, (name, total, got) => {
          if (name) currentName = name
          if (total) totalSize = total
          emit(got, 'running')
        })
        outBuf = res.data
        const stat = await fs.stat(savePathOrDir).catch(() => null)
        finalPath = stat?.isDirectory()
          ? path.join(savePathOrDir, path.basename(res.fileName || 'ymodem_received.bin'))
          : savePathOrDir
      } else {
        const res = await this.runZmodemReceive(session, reader, (name, total, got) => {
          if (name) currentName = name
          if (total) totalSize = total
          emit(got, 'running')
        })
        outBuf = res.data
        const stat = await fs.stat(savePathOrDir).catch(() => null)
        finalPath = stat?.isDirectory()
          ? path.join(savePathOrDir, path.basename(res.fileName || 'zmodem_received.bin'))
          : savePathOrDir
      }

      await fs.mkdir(path.dirname(finalPath), { recursive: true })
      await fs.writeFile(finalPath, outBuf)
      totalSize = outBuf.length
      emit(outBuf.length, 'completed')
      session.trace('modem', `${protocol.toUpperCase()} 接收完成: ${finalPath} (${outBuf.length} B)`)
      return { ok: true, savedPath: finalPath }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      emit(0, 'error', msg)
      session.trace('modem', `${protocol.toUpperCase()} 接收失败: ${msg}`)
      return { ok: false, error: msg }
    } finally {
      this.activeReaders.delete(session.tabId)
      session.setRawInterceptor(null)
    }
  }

  private async waitStartSignal(reader: ChannelByteReader): Promise<boolean> {
    for (let i = 0; i < 60; i++) {
      const b = await reader.readByte(10000)
      if (b === CRC_REQ) return true
      if (b === NAK) return false
      if (b === CAN) throw new Error('对端取消了传输')
    }
    throw new Error('未收到对端 X/YMODEM 启动信号 (C / NAK)')
  }

  private async runXmodemSend(
    session: RemoteSession,
    reader: ChannelByteReader,
    data: Buffer,
    use1k: boolean,
    onProgress: (sent: number) => void
  ): Promise<void> {
    const useCrc = await this.waitStartSignal(reader)
    const chunkSize = use1k ? 1024 : 128
    let blockNum = 1
    let offset = 0

    while (offset < data.length) {
      const slice = data.subarray(offset, Math.min(offset + chunkSize, data.length))
      const packet = buildXYBlock(blockNum, slice, use1k, useCrc)
      let acked = false
      for (let retry = 0; retry < 10; retry++) {
        session.writeRaw(packet)
        const resp = await reader.readByte(10000)
        if (resp === ACK) {
          acked = true
          break
        }
        if (resp === CAN) throw new Error('对端中止了 XMODEM 发送')
      }
      if (!acked) throw new Error(`XMODEM 块 #${blockNum} 重试超过 10 次失败`)
      offset += slice.length
      blockNum = (blockNum + 1) & 0xff
      onProgress(offset)
    }

    for (let retry = 0; retry < 5; retry++) {
      session.writeRaw(Buffer.from([EOT]))
      const resp = await reader.readByte(10000)
      if (resp === ACK) return
    }
    throw new Error('XMODEM EOT 结束确认超时')
  }

  private async runXmodemReceive(
    session: RemoteSession,
    reader: ChannelByteReader,
    onProgress: (got: number) => void
  ): Promise<Buffer> {
    const chunks: Buffer[] = []
    let expectedBlock = 1
    let total = 0

    // Standard XMODEM receiver periodically polls 'C' until sender emits first SOH/STX
    const readFirstBlockHead = async (): Promise<number> => {
      for (let attempt = 0; attempt < 15; attempt++) {
        session.writeRaw(Buffer.from([CRC_REQ]))
        try {
          const b = await reader.readByte(1000)
          if (b === SOH || b === STX || b === EOT || b === CAN) return b
        } catch {
          // retry 'C' poll
        }
      }
      throw new Error('等待 XMODEM 发送端首块超时')
    }

    let firstHead: number | null = await readFirstBlockHead()

    while (true) {
      const head = firstHead !== null ? firstHead : await reader.readByte(10000)
      firstHead = null
      if (head === EOT) {
        session.writeRaw(Buffer.from([ACK]))
        break
      }
      if (head === CAN) {
        throw new Error('对端中止了 XMODEM 传输')
      }
      if (head !== SOH && head !== STX) continue

      const size = head === STX ? 1024 : 128
      const rest = await reader.readBytes(2 + size + 2, 10000)
      const seq = rest[0]
      const inv = rest[1]
      const payload = rest.subarray(2, 2 + size)
      const crcRecv = (rest[2 + size] << 8) | rest[2 + size + 1]
      const crcCalc = crc16Xmodem(payload)

      if (((seq + inv) & 0xff) !== 0xff || crcRecv !== crcCalc) {
        session.writeRaw(Buffer.from([NAK]))
        continue
      }

      if (seq === expectedBlock) {
        chunks.push(Buffer.from(payload))
        total += payload.length
        expectedBlock = (expectedBlock + 1) & 0xff
        onProgress(total)
      }
      session.writeRaw(Buffer.from([ACK]))
    }

    return Buffer.concat(chunks)
  }

  private async runYmodemSend(
    session: RemoteSession,
    reader: ChannelByteReader,
    fileName: string,
    data: Buffer,
    onProgress: (sent: number) => void
  ): Promise<void> {
    await this.waitStartSignal(reader)

    // Block 0: filename + filesize header
    const headerBlock = buildYmodemHeaderBlock(fileName, data.length)
    let hdrAcked = false
    for (let r = 0; r < 10; r++) {
      session.writeRaw(headerBlock)
      const b = await reader.readByte(10000)
      if (b === ACK) {
        hdrAcked = true
        break
      }
      if (b === CAN) throw new Error('对端取消了 YMODEM 传输')
    }
    if (!hdrAcked) throw new Error('YMODEM 文件头未收到 ACK')

    // Wait for second 'C' to start data blocks
    await this.waitStartSignal(reader)

    let blockNum = 1
    let offset = 0
    while (offset < data.length) {
      const remaining = data.length - offset
      const use1k = remaining > 128
      const slice = data.subarray(offset, Math.min(offset + (use1k ? 1024 : 128), data.length))
      const packet = buildXYBlock(blockNum, slice, use1k, true)
      let acked = false
      for (let retry = 0; retry < 10; retry++) {
        session.writeRaw(packet)
        const resp = await reader.readByte(10000)
        if (resp === ACK) {
          acked = true
          break
        }
        if (resp === CAN) throw new Error('对端中止了 YMODEM 传输')
      }
      if (!acked) throw new Error(`YMODEM 块 #${blockNum} 发送失败`)
      offset += slice.length
      blockNum = (blockNum + 1) & 0xff
      onProgress(offset)
    }

    // EOT handshake (YMODEM allows NAK then second EOT -> ACK)
    session.writeRaw(Buffer.from([EOT]))
    let resp = await reader.readByte(10000)
    if (resp === NAK) {
      session.writeRaw(Buffer.from([EOT]))
      resp = await reader.readByte(10000)
    }
    if (resp !== ACK) throw new Error('YMODEM EOT 未收到确认')

    // Final empty batch header block
    await this.waitStartSignal(reader)
    session.writeRaw(buildYmodemHeaderBlock('', 0))
    await reader.readByte(10000)
  }

  private async runYmodemReceive(
    session: RemoteSession,
    reader: ChannelByteReader,
    onProgress: (fileName: string, total: number, got: number) => void
  ): Promise<{ fileName: string; data: Buffer }> {
    // Standard YMODEM receiver polls 'C' until Block 0 header arrives
    let head0 = 0
    for (let attempt = 0; attempt < 15; attempt++) {
      session.writeRaw(Buffer.from([CRC_REQ]))
      try {
        const b = await reader.readByte(1000)
        if (b === SOH || b === STX || b === CAN) {
          head0 = b
          break
        }
      } catch {
        // retry 'C'
      }
    }
    if (head0 !== SOH && head0 !== STX) {
      throw new Error(`YMODEM 帧头异常 (0x${head0.toString(16)})`)
    }
    const size0 = head0 === STX ? 1024 : 128
    const rest0 = await reader.readBytes(2 + size0 + 2, 10000)
    const metaPayload = rest0.subarray(2, 2 + size0)
    const zeroIdx = metaPayload.indexOf(0)
    const fileName = zeroIdx > 0 ? metaPayload.subarray(0, zeroIdx).toString('utf8') : 'received.bin'
    const sizeEnd = metaPayload.indexOf(0, zeroIdx + 1)
    const sizeStr =
      zeroIdx >= 0 && sizeEnd > zeroIdx
        ? metaPayload.subarray(zeroIdx + 1, sizeEnd).toString('ascii').trim().split(' ')[0]
        : '0'
    const declaredSize = Number(sizeStr) || 0

    // ACK Block 0 + send 'C' to start payload
    session.writeRaw(Buffer.from([ACK, CRC_REQ]))

    const chunks: Buffer[] = []
    let expectedBlock = 1
    let got = 0

    while (true) {
      const head = await reader.readByte(10000)
      if (head === EOT) {
        session.writeRaw(Buffer.from([ACK, CRC_REQ]))
        // Consume final empty Block 0
        const endHdr = await reader.readByte(5000).catch(() => 0)
        if (endHdr === SOH || endHdr === STX) {
          const sz = endHdr === STX ? 1024 : 128
          await reader.readBytes(2 + sz + 2, 5000).catch(() => {})
          session.writeRaw(Buffer.from([ACK]))
        }
        break
      }
      if (head === CAN) throw new Error('对端取消了 YMODEM 发送')
      if (head !== SOH && head !== STX) continue

      const size = head === STX ? 1024 : 128
      const rest = await reader.readBytes(2 + size + 2, 10000)
      const seq = rest[0]
      const inv = rest[1]
      const payload = rest.subarray(2, 2 + size)
      const crcRecv = (rest[2 + size] << 8) | rest[2 + size + 1]
      if (((seq + inv) & 0xff) !== 0xff || crcRecv !== crc16Xmodem(payload)) {
        session.writeRaw(Buffer.from([NAK]))
        continue
      }
      if (seq === expectedBlock) {
        chunks.push(Buffer.from(payload))
        got += payload.length
        expectedBlock = (expectedBlock + 1) & 0xff
        onProgress(fileName, declaredSize, Math.min(got, declaredSize || got))
      }
      session.writeRaw(Buffer.from([ACK]))
    }

    const combined = Buffer.concat(chunks)
    const trimmed = declaredSize > 0 && declaredSize < combined.length
      ? combined.subarray(0, declaredSize)
      : combined
    return { fileName, data: trimmed }
  }

  private async runZmodemSend(
    session: RemoteSession,
    reader: ChannelByteReader,
    fileName: string,
    data: Buffer,
    onProgress: (sent: number) => void
  ): Promise<void> {
    // 1. Send ZRQINIT and wait for remote ZRINIT
    session.writeRaw(encodeZmodemHexHeader(ZRQINIT))
    const init = await readZmodemHeader(reader, 15000)
    if (init.type !== ZRINIT) {
      throw new Error(`ZMODEM 期望 ZRINIT(1)，实际收到帧类型 ${init.type}`)
    }

    // 2. Send ZFILE binary header (ZBIN16) + filename/size subpacket
    session.writeRaw(encodeZmodemBinHeader(ZFILE, [0, 0, 0, 0]))
    const meta = Buffer.from(`${fileName}\0${data.length} 0 0\0`, 'utf8')
    session.writeRaw(encodeZmodemSubpacket(meta, ZCRCW))

    let posHdr = await readZmodemHeader(reader, 15000)
    // Skip duplicate ZRINIT frames sent by receiver in response to ZRQINIT
    let dupGuard = 0
    while (posHdr.type === ZRINIT && dupGuard++ < 5) {
      posHdr = await readZmodemHeader(reader, 15000)
    }
    if (posHdr.type === ZSKIP) {
      throw new Error('远端跳过该文件 (ZSKIP)')
    }
    if (posHdr.type !== ZRPOS) {
      throw new Error(`ZMODEM 期望 ZRPOS(9)，收到 ${posHdr.type}`)
    }

    let offset =
      posHdr.flags[0] | (posHdr.flags[1] << 8) | (posHdr.flags[2] << 16) | (posHdr.flags[3] << 24)
    offset = Math.max(0, Math.min(offset, data.length))

    // 3. Stream ZDATA binary header (ZBIN16) + 1024-byte subpackets
    session.writeRaw(
      encodeZmodemBinHeader(ZDATA, [
        offset & 0xff,
        (offset >> 8) & 0xff,
        (offset >> 16) & 0xff,
        (offset >> 24) & 0xff
      ])
    )
    const CHUNK = 1024
    while (offset < data.length) {
      const nextEnd = Math.min(offset + CHUNK, data.length)
      const slice = data.subarray(offset, nextEnd)
      const isLast = nextEnd >= data.length
      session.writeRaw(encodeZmodemSubpacket(slice, isLast ? ZCRCE : ZCRCG))
      offset = nextEnd
      onProgress(offset)
    }

    // 4. Send ZEOF and wait for ZRINIT
    session.writeRaw(
      encodeZmodemHexHeader(ZEOF, [
        data.length & 0xff,
        (data.length >> 8) & 0xff,
        (data.length >> 16) & 0xff,
        (data.length >> 24) & 0xff
      ])
    )
    await readZmodemHeader(reader, 15000)

    // 5. Send ZFIN -> expect ZFIN -> reply "OO"
    session.writeRaw(encodeZmodemHexHeader(ZFIN))
    await readZmodemHeader(reader, 10000).catch(() => {})
    session.writeRaw(Buffer.from('OO', 'ascii'))
  }

  private async runZmodemReceive(
    session: RemoteSession,
    reader: ChannelByteReader,
    onProgress: (fileName: string, total: number, got: number) => void
  ): Promise<{ fileName: string; data: Buffer }> {
    // 1. Announce receiver ready (ZRINIT)
    session.writeRaw(encodeZmodemHexHeader(ZRINIT, [0, 0, 0, 0x03]))

    let fileName = 'zmodem_received.bin'
    let declaredSize = 0
    const chunks: Buffer[] = []
    let received = 0

    while (true) {
      const hdr = await readZmodemHeader(reader, 15000)
      if (hdr.type === ZRQINIT) {
        session.writeRaw(encodeZmodemHexHeader(ZRINIT, [0, 0, 0, 0x03]))
        continue
      }
      if (hdr.type === ZFILE) {
        const sub = await readZmodemSubpacket(reader, 15000)
        const zeroIdx = sub.data.indexOf(0)
        if (zeroIdx > 0) {
          fileName = sub.data.subarray(0, zeroIdx).toString('utf8')
          const metaStr = sub.data.subarray(zeroIdx + 1).toString('ascii')
          declaredSize = Number(metaStr.trim().split(' ')[0]) || 0
        }
        onProgress(fileName, declaredSize, 0)
        session.writeRaw(encodeZmodemHexHeader(ZRPOS, [0, 0, 0, 0]))
        continue
      }
      if (hdr.type === ZDATA) {
        while (true) {
          const sub = await readZmodemSubpacket(reader, 15000)
          chunks.push(sub.data)
          received += sub.data.length
          onProgress(fileName, declaredSize, received)
          if (sub.frameEnd === ZCRCE || sub.frameEnd === ZCRCW) {
            break
          }
        }
        continue
      }
      if (hdr.type === ZEOF) {
        session.writeRaw(encodeZmodemHexHeader(ZRINIT, [0, 0, 0, 0x03]))
        continue
      }
      if (hdr.type === ZFIN) {
        session.writeRaw(encodeZmodemHexHeader(ZFIN))
        break
      }
    }

    return { fileName, data: Buffer.concat(chunks) }
  }
}
