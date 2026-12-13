/**
 * High-speed Pipelined SFTP Transfer Engine & Queue Manager.
 * Core dedicated-channel fastXfer (2 MiB sliding window, adaptive upload chunks,
 * fstat->stat fallback, pause/resume/cancel) adapted from electerm/src/app/server/transfer.js (MIT License).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { Client as SshClient, SFTPWrapper } from 'ssh2'
import type { TransferDirection, TransferItem } from '../../src/shared/types'
import { joinPosix } from './sftp-service'

const DEFAULT_CHUNK_SIZE = 32 * 1024
const DEFAULT_CONCURRENCY = 64
const LARGE_UPLOAD_CHUNK_SIZE = 128 * 1024
const TRANSFER_WINDOW = DEFAULT_CHUNK_SIZE * DEFAULT_CONCURRENCY // 2 MiB

interface ActiveJob {
  item: TransferItem
  paused: boolean
  cancelled: boolean
  abortHandles: Set<() => void>
}

interface TransferEndpoint {
  open: (p: string, flags: string, cb: (err: Error | null, handle: any) => void) => void
  fstat: (handle: any, cb: (err: Error | null, stats: { size: number }) => void) => void
  stat: (p: string, cb: (err: Error | null, stats: { size: number }) => void) => void
  read: (
    handle: any,
    buf: Buffer,
    offset: number,
    length: number,
    position: number,
    cb: (err: Error | null, bytesRead: number, buffer?: Buffer) => void
  ) => void
  write: (
    handle: any,
    buf: Buffer,
    offset: number,
    length: number,
    position: number,
    cb: (err: Error | null) => void
  ) => void
  close: (handle: any, cb: (err: Error | null) => void) => void
  getMaxWriteLength?: (handle: any) => number
}

function openDedicatedSftp(conn: SshClient): Promise<SFTPWrapper> {
  return new Promise<SFTPWrapper>((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) reject(err)
      else resolve(sftp)
    })
  })
}

async function ensureRemoteDir(sftp: SFTPWrapper, remoteDir: string): Promise<void> {
  const parts = path.posix.normalize(remoteDir).split('/').filter(Boolean)
  let current = remoteDir.startsWith('/') ? '' : '.'
  for (const part of parts) {
    current = current === '' ? `/${part}` : `${current}/${part}`
    await new Promise<void>((resolve) => {
      sftp.mkdir(current, () => resolve())
    })
  }
}

async function collectLocalFiles(
  rootLocal: string,
  rootRemote: string
): Promise<Array<{ localPath: string; remotePath: string; size: number }>> {
  const list: Array<{ localPath: string; remotePath: string; size: number }> = []
  const walk = async (curLocal: string, curRemote: string) => {
    const entries = await fsp.readdir(curLocal, { withFileTypes: true })
    for (const entry of entries) {
      const nextLocal = path.join(curLocal, entry.name)
      const nextRemote = joinPosix(curRemote, entry.name)
      if (entry.isDirectory()) {
        await walk(nextLocal, nextRemote)
      } else if (entry.isFile()) {
        const st = await fsp.stat(nextLocal)
        list.push({ localPath: nextLocal, remotePath: nextRemote, size: st.size })
      }
    }
  }
  await walk(rootLocal, rootRemote)
  return list
}

async function collectRemoteFiles(
  sftp: SFTPWrapper,
  rootRemote: string,
  rootLocal: string
): Promise<Array<{ localPath: string; remotePath: string; size: number }>> {
  const list: Array<{ localPath: string; remotePath: string; size: number }> = []
  const readdir = (p: string) =>
    new Promise<any[]>((resolve, reject) => {
      sftp.readdir(p, (err, entries) => (err ? reject(err) : resolve(entries || [])))
    })

  const walk = async (curRemote: string, curLocal: string) => {
    const entries = await readdir(curRemote)
    for (const entry of entries) {
      if (entry.filename === '.' || entry.filename === '..') continue
      const nextRemote = joinPosix(curRemote, entry.filename)
      const nextLocal = path.join(curLocal, entry.filename)
      const mode = entry.attrs?.mode
      const isDir =
        typeof mode === 'number'
          ? (mode & 0o170000) === 0o040000
          : Boolean(entry.longname?.startsWith('d'))
      if (isDir) {
        await walk(nextRemote, nextLocal)
      } else {
        list.push({
          localPath: nextLocal,
          remotePath: nextRemote,
          size: Number(entry.attrs?.size || 0)
        })
      }
    }
  }
  await walk(rootRemote, rootLocal)
  return list
}

function fastXferFile(params: {
  sftp: SFTPWrapper
  direction: TransferDirection
  localPath: string
  remotePath: string
  job: ActiveJob
  onBytes: (deltaBytes: number, fileTotal: number) => void
}): Promise<void> {
  const { sftp, direction, localPath, remotePath, job, onBytes } = params
  const isDownload = direction === 'download'
  const src = (isDownload ? sftp : fs) as unknown as TransferEndpoint
  const dst = (isDownload ? fs : sftp) as unknown as TransferEndpoint
  const srcPath = isDownload ? remotePath : localPath
  const dstPath = isDownload ? localPath : remotePath

  return new Promise<void>((resolve, reject) => {
    let srcHandle: any = null
    let dstHandle: any = null
    let settled = false
    const timers = new Set<NodeJS.Timeout>()

    const cleanupHandles = (err?: Error) => {
      if (settled) return
      settled = true
      timers.forEach((t) => clearTimeout(t))
      timers.clear()
      job.abortHandles.delete(cancelNow)

      const toClose: Array<{ ep: TransferEndpoint; h: any }> = []
      if (srcHandle !== null) toClose.push({ ep: src, h: srcHandle })
      if (dstHandle !== null) toClose.push({ ep: dst, h: dstHandle })
      srcHandle = null
      dstHandle = null

      if (toClose.length === 0) {
        if (err) reject(err)
        else resolve()
        return
      }

      let left = toClose.length
      const doneOne = () => {
        if (--left === 0) {
          if (err) reject(err)
          else resolve()
        }
      }
      for (const item of toClose) {
        try {
          item.ep.close(item.h, () => doneOne())
        } catch {
          doneOne()
        }
      }
    }

    const cancelNow = () => {
      cleanupHandles(new Error('传输已取消'))
    }
    job.abortHandles.add(cancelNow)

    if (job.cancelled) {
      cleanupHandles(new Error('传输已取消'))
      return
    }

    src.open(srcPath, 'r', (openSrcErr, handle) => {
      if (openSrcErr) return cleanupHandles(openSrcErr)
      if (job.cancelled) {
        srcHandle = handle
        return cleanupHandles(new Error('传输已取消'))
      }
      srcHandle = handle

      const onStat = (statErr: Error | null, stats: { size: number }) => {
        if (statErr) {
          if (src !== (fs as unknown as TransferEndpoint)) {
            src.stat(srcPath, (fallbackErr, fallbackStats) => {
              if (fallbackErr) return cleanupHandles(fallbackErr)
              onStat(null, fallbackStats)
            })
            return
          }
          return cleanupHandles(statErr)
        }

        const fsize = stats.size
        onBytes(0, fsize)

        dst.open(dstPath, 'w', (openDstErr, dHandle) => {
          if (openDstErr) return cleanupHandles(openDstErr)
          dstHandle = dHandle
          if (job.cancelled) return cleanupHandles(new Error('传输已取消'))
          if (fsize <= 0) return cleanupHandles()

          let chunkSize = DEFAULT_CHUNK_SIZE
          let concurrency = DEFAULT_CONCURRENCY

          if (!isDownload && typeof dst.getMaxWriteLength === 'function') {
            const maxWrite = dst.getMaxWriteLength(dHandle)
            if (maxWrite === 0) {
              return cleanupHandles(new Error('SFTP 单包长度不足，无法写入'))
            }
            if (maxWrite >= LARGE_UPLOAD_CHUNK_SIZE && fsize >= TRANSFER_WINDOW) {
              chunkSize = LARGE_UPLOAD_CHUNK_SIZE
              concurrency = Math.max(1, Math.floor(TRANSFER_WINDOW / chunkSize))
            } else if (maxWrite < chunkSize) {
              chunkSize = maxWrite
            }
          }

          let bufSize = chunkSize * concurrency
          while (bufSize > fsize) {
            if (concurrency === 1) {
              bufSize = fsize
              break
            }
            bufSize -= chunkSize
            concurrency--
          }

          const readBuf = Buffer.allocUnsafe(bufSize)
          let pdst = 0
          let completed = 0

          const singleRead = (bufOffset: number, filePos: number, len: number) => {
            if (settled || job.cancelled) return
            if (job.paused) {
              const t = setTimeout(() => {
                timers.delete(t)
                singleRead(bufOffset, filePos, len)
              }, 80)
              timers.add(t)
              return
            }

            src.read(srcHandle, readBuf, bufOffset, len, filePos, (readErr, bytesRead) => {
              if (settled) return
              if (readErr) return cleanupHandles(readErr)
              if (job.cancelled) return cleanupHandles(new Error('传输已取消'))

              dst.write(dstHandle, readBuf, bufOffset, bytesRead, filePos, (writeErr) => {
                if (settled) return
                if (writeErr) return cleanupHandles(writeErr)

                completed += bytesRead
                onBytes(bytesRead, fsize)

                if (bytesRead < len) {
                  singleRead(bufOffset, filePos + bytesRead, len - bytesRead)
                  return
                }

                if (completed >= fsize) {
                  cleanupHandles()
                  return
                }

                if (pdst >= fsize) return

                const nextLen = pdst + chunkSize > fsize ? fsize - pdst : chunkSize
                const nextPos = pdst
                pdst += nextLen
                singleRead(bufOffset, nextPos, nextLen)
              })
            })
          }

          let started = 0
          let bufOffset = 0
          while (pdst < fsize && started < concurrency) {
            const len = pdst + chunkSize > fsize ? fsize - pdst : chunkSize
            const pos = pdst
            pdst += len
            singleRead(bufOffset, pos, len)
            bufOffset += len
            started++
          }
        })
      }

      src.fstat(handle, onStat)
    })
  })
}

export class TransferManager {
  private jobs = new Map<string, ActiveJob>()
  private onUpdate: (item: TransferItem) => void

  constructor(onUpdate: (item: TransferItem) => void) {
    this.onUpdate = onUpdate
  }

  list(): TransferItem[] {
    return Array.from(this.jobs.values())
      .map((j) => ({ ...j.item }))
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  clearFinished(): void {
    for (const [id, job] of this.jobs.entries()) {
      if (
        job.item.status === 'completed' ||
        job.item.status === 'error' ||
        job.item.status === 'cancelled'
      ) {
        this.jobs.delete(id)
      }
    }
  }

  pause(transferId: string): void {
    const job = this.jobs.get(transferId)
    if (!job || job.item.status !== 'running') return
    job.paused = true
    job.item.status = 'paused'
    job.item.speed = 0
    this.emit(job.item)
  }

  resume(transferId: string): void {
    const job = this.jobs.get(transferId)
    if (!job || job.item.status !== 'paused') return
    job.paused = false
    job.item.status = 'running'
    this.emit(job.item)
  }

  cancel(transferId: string): void {
    const job = this.jobs.get(transferId)
    if (!job) return
    if (job.item.status === 'completed' || job.item.status === 'cancelled') return
    job.cancelled = true
    job.paused = false
    job.item.status = 'cancelled'
    job.item.speed = 0
    job.item.finishedAt = Date.now()
    for (const abort of job.abortHandles) {
      try {
        abort()
      } catch {
        // ignore
      }
    }
    this.emit(job.item)
  }

  cancelForTab(tabId: string): void {
    for (const [id, job] of this.jobs.entries()) {
      if (job.item.tabId === tabId && (job.item.status === 'running' || job.item.status === 'paused')) {
        this.cancel(id)
      }
    }
  }

  async start(
    conn: SshClient,
    req: {
      tabId: string
      direction: TransferDirection
      localPath: string
      remotePath: string
      isDirectory: boolean
    }
  ): Promise<TransferItem> {
    const id = `tx-${crypto.randomUUID().slice(0, 8)}`
    const fileName =
      req.direction === 'upload'
        ? path.basename(req.localPath)
        : path.posix.basename(req.remotePath)

    const item: TransferItem = {
      id,
      tabId: req.tabId,
      direction: req.direction,
      localPath: req.localPath,
      remotePath: req.remotePath,
      fileName,
      isDirectory: req.isDirectory,
      status: 'running',
      transferred: 0,
      total: 0,
      speed: 0,
      startedAt: Date.now()
    }

    const job: ActiveJob = {
      item,
      paused: false,
      cancelled: false,
      abortHandles: new Set()
    }

    this.jobs.set(id, job)
    this.emit(item)

    void this.runJob(conn, job)
    return { ...item }
  }

  private emit(item: TransferItem): void {
    this.onUpdate({ ...item })
  }

  private async runJob(conn: SshClient, job: ActiveJob): Promise<void> {
    const { item } = job
    let sftp: SFTPWrapper | null = null
    let lastEmitTime = Date.now()
    let lastBytes = 0

    const reportProgress = (force = false) => {
      const now = Date.now()
      const dt = now - lastEmitTime
      if (!force && dt < 180) return
      const delta = item.transferred - lastBytes
      item.speed = dt > 0 ? Math.max(0, Math.round((delta * 1000) / dt)) : 0
      lastEmitTime = now
      lastBytes = item.transferred
      this.emit(item)
    }

    try {
      // Dedicated SFTP channel per transfer keeps interactive directory browsing instantaneous
      sftp = await openDedicatedSftp(conn)

      if (!item.isDirectory) {
        if (item.direction === 'download') {
          await fsp.mkdir(path.dirname(item.localPath), { recursive: true })
        } else {
          await ensureRemoteDir(sftp, path.posix.dirname(item.remotePath))
        }

        await fastXferFile({
          sftp,
          direction: item.direction,
          localPath: item.localPath,
          remotePath: item.remotePath,
          job,
          onBytes: (delta, fileTotal) => {
            if (item.total === 0 && fileTotal > 0) item.total = fileTotal
            item.transferred += delta
            reportProgress(false)
          }
        })
      } else {
        const files =
          item.direction === 'upload'
            ? await collectLocalFiles(item.localPath, item.remotePath)
            : await collectRemoteFiles(sftp, item.remotePath, item.localPath)

        item.total = files.reduce((sum, f) => sum + f.size, 0)
        if (item.direction === 'upload') {
          await ensureRemoteDir(sftp, item.remotePath)
        } else {
          await fsp.mkdir(item.localPath, { recursive: true })
        }
        reportProgress(true)

        for (const f of files) {
          if (job.cancelled) throw new Error('传输已取消')
          if (item.direction === 'upload') {
            await ensureRemoteDir(sftp, path.posix.dirname(f.remotePath))
          } else {
            await fsp.mkdir(path.dirname(f.localPath), { recursive: true })
          }
          await fastXferFile({
            sftp,
            direction: item.direction,
            localPath: f.localPath,
            remotePath: f.remotePath,
            job,
            onBytes: (delta) => {
              item.transferred += delta
              reportProgress(false)
            }
          })
        }
      }

      if (!job.cancelled) {
        item.status = 'completed'
        if (item.total > 0) item.transferred = item.total
        item.speed = 0
        item.finishedAt = Date.now()
        this.emit(item)
      }
    } catch (err) {
      if (!job.cancelled) {
        item.status = 'error'
        item.error = err instanceof Error ? err.message : String(err)
        item.speed = 0
        item.finishedAt = Date.now()
        this.emit(item)
      }
    } finally {
      if (sftp) {
        try {
          sftp.end()
        } catch {
          // ignore
        }
      }
    }
  }
}
