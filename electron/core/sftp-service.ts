/**
 * SFTP File Operations Service.
 * Adapted from electerm/src/app/server/session-sftp.js & sftp-file.js (MIT License).
 */
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import type { Client as SshClient, SFTPWrapper } from 'ssh2'
import type { FileEntry } from '../../src/shared/types'

const MODE_TYPE_MASK = 0o170000
const MODE_DIR = 0o040000
const MODE_SYMLINK = 0o120000
const MAX_INLINE_EDIT_BYTES = 5 * 1024 * 1024 // 5 MiB safety guard

function formatPermissions(mode: number | undefined, type: 'd' | '-' | 'l', longname = ''): string {
  if (typeof mode === 'number') {
    const perms = [
      mode & 0o400 ? 'r' : '-',
      mode & 0o200 ? 'w' : '-',
      mode & 0o100 ? 'x' : '-',
      mode & 0o040 ? 'r' : '-',
      mode & 0o020 ? 'w' : '-',
      mode & 0o010 ? 'x' : '-',
      mode & 0o004 ? 'r' : '-',
      mode & 0o002 ? 'w' : '-',
      mode & 0o001 ? 'x' : '-'
    ]
    return type + perms.join('')
  }
  if (longname.length >= 10) {
    return longname.slice(0, 10)
  }
  return `${type}---------`
}

function escapePosixArg(value: string): string {
  return `"${String(value).replace(/["\\$`]/g, '\\$&')}"`
}

export function joinPosix(dir: string, name: string): string {
  const cleanDir = dir.endsWith('/') ? dir : `${dir}/`
  return path.posix.normalize(cleanDir + name)
}

export class SftpService {
  private sftpMap = new Map<string, SFTPWrapper>()
  private openingMap = new Map<string, Promise<SFTPWrapper>>()

  async getSftp(tabId: string, conn: SshClient): Promise<SFTPWrapper> {
    const existing = this.sftpMap.get(tabId)
    if (existing) return existing

    const inflight = this.openingMap.get(tabId)
    if (inflight) return inflight

    const promise = new Promise<SFTPWrapper>((resolve, reject) => {
      conn.sftp((err, sftp) => {
        this.openingMap.delete(tabId)
        if (err) {
          reject(new Error(`打开 SFTP 子系统失败: ${err.message}`))
          return
        }
        sftp.on('close', () => {
          if (this.sftpMap.get(tabId) === sftp) {
            this.sftpMap.delete(tabId)
          }
        })
        sftp.on('end', () => {
          if (this.sftpMap.get(tabId) === sftp) {
            this.sftpMap.delete(tabId)
          }
        })
        this.sftpMap.set(tabId, sftp)
        resolve(sftp)
      })
    })

    this.openingMap.set(tabId, promise)
    return promise
  }

  close(tabId: string): void {
    const sftp = this.sftpMap.get(tabId)
    if (sftp) {
      try {
        sftp.end()
      } catch {
        // ignore
      }
      this.sftpMap.delete(tabId)
    }
    this.openingMap.delete(tabId)
  }

  async getHomeDir(tabId: string, conn: SshClient): Promise<string> {
    const sftp = await this.getSftp(tabId, conn)
    return new Promise<string>((resolve) => {
      sftp.realpath('.', (err, absPath) => {
        if (err || !absPath) {
          resolve('/')
        } else {
          resolve(absPath)
        }
      })
    })
  }

  async list(tabId: string, conn: SshClient, remotePath: string): Promise<FileEntry[]> {
    const sftp = await this.getSftp(tabId, conn)
    const targetPath = remotePath || '/'
    const rawList = await new Promise<
      Array<{ filename: string; longname: string; attrs: SFTPWrapper extends never ? never : any }>
    >((resolve, reject) => {
      sftp.readdir(targetPath, (err, list) => {
        if (err) reject(err)
        else resolve(list || [])
      })
    })

    const entries: FileEntry[] = rawList
      .filter((item) => item.filename !== '.' && item.filename !== '..')
      .map((item) => {
        const attrs = item.attrs || {}
        const mode: number | undefined = typeof attrs.mode === 'number' ? attrs.mode : undefined
        let type: 'd' | '-' | 'l' = '-'
        if (typeof mode === 'number') {
          const masked = mode & MODE_TYPE_MASK
          if (masked === MODE_DIR) type = 'd'
          else if (masked === MODE_SYMLINK) type = 'l'
        } else if (item.longname?.startsWith('d')) {
          type = 'd'
        } else if (item.longname?.startsWith('l')) {
          type = 'l'
        }

        return {
          name: item.filename,
          path: joinPosix(targetPath, item.filename),
          type,
          size: type === 'd' ? 0 : Number(attrs.size || 0),
          modifyTime: Number.isFinite(attrs.mtime) ? attrs.mtime * 1000 : undefined,
          mode,
          permissions: formatPermissions(mode, type, item.longname),
          owner: attrs.uid,
          group: attrs.gid,
          isHidden: item.filename.startsWith('.')
        }
      })

    return entries.sort((a, b) => {
      if (a.type === 'd' && b.type !== 'd') return -1
      if (a.type !== 'd' && b.type === 'd') return 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })
  }

  async stat(tabId: string, conn: SshClient, remotePath: string): Promise<FileEntry> {
    const sftp = await this.getSftp(tabId, conn)
    const st = await new Promise<any>((resolve, reject) => {
      sftp.stat(remotePath, (err, stats) => {
        if (err) reject(err)
        else resolve(stats)
      })
    })
    const isDir = typeof st.isDirectory === 'function' ? st.isDirectory() : (st.mode & MODE_TYPE_MASK) === MODE_DIR
    const type: 'd' | '-' | 'l' = isDir ? 'd' : '-'
    const name = path.posix.basename(remotePath) || '/'
    return {
      name,
      path: remotePath,
      type,
      size: isDir ? 0 : Number(st.size || 0),
      modifyTime: Number.isFinite(st.mtime) ? st.mtime * 1000 : undefined,
      mode: st.mode,
      permissions: formatPermissions(st.mode, type),
      owner: st.uid,
      group: st.gid,
      isHidden: name.startsWith('.')
    }
  }

  async mkdir(tabId: string, conn: SshClient, remotePath: string): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    await new Promise<void>((resolve, reject) => {
      sftp.mkdir(remotePath, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async touch(tabId: string, conn: SshClient, remotePath: string): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    const handle = await new Promise<Buffer>((resolve, reject) => {
      sftp.open(remotePath, 'w', (err, fd) => {
        if (err) reject(err)
        else resolve(fd)
      })
    })
    await new Promise<void>((resolve, reject) => {
      sftp.close(handle, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async rename(
    tabId: string,
    conn: SshClient,
    oldPath: string,
    newPath: string
  ): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    await new Promise<void>((resolve, reject) => {
      sftp.rename(oldPath, newPath, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  async chmod(tabId: string, conn: SshClient, remotePath: string, mode: number): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    await new Promise<void>((resolve, reject) => {
      sftp.chmod(remotePath, mode, (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  private execRemote(conn: SshClient, cmd: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      conn.exec(cmd, (err, stream) => {
        if (err) return reject(err)
        let stderr = ''
        stream.stderr.on('data', (d: Buffer) => {
          stderr += d.toString()
        })
        stream.on('close', (code: number | null) => {
          if (code && code !== 0) {
            reject(new Error(stderr.trim() || `远端命令退出码 ${code}`))
          } else {
            resolve()
          }
        })
      })
    })
  }

  private async removeDirectoryRecursiveSftp(
    tabId: string,
    conn: SshClient,
    remotePath: string
  ): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    const items = await this.list(tabId, conn, remotePath)
    for (const item of items) {
      if (item.type === 'd') {
        await this.removeDirectoryRecursiveSftp(tabId, conn, item.path)
      } else {
        await new Promise<void>((resolve, reject) => {
          sftp.unlink(item.path, (err) => (err ? reject(err) : resolve()))
        })
      }
    }
    await new Promise<void>((resolve, reject) => {
      sftp.rmdir(remotePath, (err) => (err ? reject(err) : resolve()))
    })
  }

  async remove(
    tabId: string,
    conn: SshClient,
    remotePath: string,
    isDirectory: boolean
  ): Promise<void> {
    if (!isDirectory) {
      const sftp = await this.getSftp(tabId, conn)
      await new Promise<void>((resolve, reject) => {
        sftp.unlink(remotePath, (err) => (err ? reject(err) : resolve()))
      })
      return
    }
    // Electerm pattern: try fast POSIX rm -rf first, fall back to recursive SFTP traversal
    try {
      await this.execRemote(conn, `rm -rf ${escapePosixArg(remotePath)}`)
    } catch {
      await this.removeDirectoryRecursiveSftp(tabId, conn, remotePath)
    }
  }

  async readFile(
    tabId: string,
    conn: SshClient,
    remotePath: string
  ): Promise<{ content: string; size: number }> {
    const info = await this.stat(tabId, conn, remotePath)
    if (info.type === 'd') {
      throw new Error('不能在线编辑目录')
    }
    if (info.size > MAX_INLINE_EDIT_BYTES) {
      throw new Error(`文件体积超过 5 MB（${(info.size / 1024 / 1024).toFixed(1)} MB），请下载后使用本地编辑器打开`)
    }

    const sftp = await this.getSftp(tabId, conn)
    const buf = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      let settled = false
      const done = (err?: Error) => {
        if (settled) return
        settled = true
        if (err) reject(err)
        else resolve(Buffer.concat(chunks))
      }

      const collector = new Writable({
        write(chunk: Buffer, _enc, cb) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          cb()
        }
      })

      collector.on('finish', () => done())
      collector.on('error', (err) => done(err))

      const readStream = sftp.createReadStream(remotePath, {
        highWaterMark: 256 * 1024
      })
      // Electerm fix: always capture source stream error so promise never hangs
      readStream.on('error', (err: Error) => {
        collector.destroy()
        done(err)
      })
      readStream.pipe(collector)
    })

    return { content: buf.toString('utf8'), size: buf.length }
  }

  async writeFile(
    tabId: string,
    conn: SshClient,
    remotePath: string,
    content: string
  ): Promise<void> {
    const sftp = await this.getSftp(tabId, conn)
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const done = (err?: Error) => {
        if (settled) return
        settled = true
        if (err) reject(err)
        else resolve()
      }

      const writeStream = sftp.createWriteStream(remotePath, {
        highWaterMark: 256 * 1024
      })
      writeStream.on('close', () => done())
      writeStream.on('error', (err: Error) => done(err))

      const source = new Readable({
        read() {}
      })
      source.push(Buffer.from(content, 'utf8'))
      source.push(null)
      source.pipe(writeStream)
    })
  }
}
