declare module 'ssh2' {
  import type { EventEmitter } from 'node:events'
  import type { Duplex, Readable, Writable } from 'node:stream'

  export interface ConnectConfig {
    host?: string
    port?: number
    username?: string
    password?: string
    privateKey?: string | Buffer
    passphrase?: string
    agent?: string
    agentForward?: boolean
    tryKeyboard?: boolean
    readyTimeout?: number
    keepaliveInterval?: number
    keepaliveCountMax?: number
    sock?: NodeJS.ReadWriteStream
    algorithms?: {
      kex?: string[]
      cipher?: string[]
      serverHostKey?: string[]
      hmac?: string[]
      compress?: string[]
    }
  }

  export interface ClientChannel extends Duplex {
    stderr: Readable
    setWindow(rows: number, cols: number, height: number, width: number): void
  }

  export interface FileEntry {
    filename: string
    longname: string
    attrs: {
      mode: number
      uid: number
      gid: number
      size: number
      atime: number
      mtime: number
    }
  }

  export interface Stats {
    mode: number
    uid: number
    gid: number
    size: number
    atime: number
    mtime: number
    isDirectory(): boolean
    isFile(): boolean
    isSymbolicLink(): boolean
  }

  export interface SFTPWrapper extends EventEmitter {
    realpath(path: string, cb: (err: Error | null, absPath: string) => void): void
    readdir(location: string, cb: (err: Error | null, list: FileEntry[]) => void): void
    stat(path: string, cb: (err: Error | null, stats: Stats) => void): void
    fstat(handle: Buffer, cb: (err: Error | null, stats: Stats) => void): void
    mkdir(path: string, cb: (err: Error | null) => void): void
    rmdir(path: string, cb: (err: Error | null) => void): void
    unlink(path: string, cb: (err: Error | null) => void): void
    rename(srcPath: string, dstPath: string, cb: (err: Error | null) => void): void
    chmod(path: string, mode: number | string, cb: (err: Error | null) => void): void
    open(filename: string, flags: string, cb: (err: Error | null, handle: Buffer) => void): void
    close(handle: Buffer, cb: (err: Error | null) => void): void
    read(
      handle: Buffer,
      buffer: Buffer,
      offset: number,
      length: number,
      position: number,
      cb: (err: Error | null, bytesRead: number, buffer: Buffer, position: number) => void
    ): void
    write(
      handle: Buffer,
      buffer: Buffer,
      offset: number,
      length: number,
      position: number,
      cb: (err: Error | null) => void
    ): void
    createReadStream(path: string, options?: { highWaterMark?: number }): Readable
    createWriteStream(path: string, options?: { highWaterMark?: number; mode?: number }): Writable
    getMaxWriteLength?(handle: Buffer): number
    end(): void
  }

  export class Client extends EventEmitter {
    connect(config: ConnectConfig): this
    end(): this
    shell(
      window: { term?: string; cols?: number; rows?: number },
      cb: (err: Error | null, stream: ClientChannel) => void
    ): boolean
    exec(command: string, cb: (err: Error | null, stream: ClientChannel) => void): boolean
    sftp(cb: (err: Error | null, sftp: SFTPWrapper) => void): boolean
    forwardOut(
      srcIP: string,
      srcPort: number,
      dstIP: string,
      dstPort: number,
      cb: (err: Error | null, stream: ClientChannel) => void
    ): boolean
    on(
      event: 'keyboard-interactive',
      listener: (
        name: string,
        instructions: string,
        lang: string,
        prompts: Array<{ prompt: string; echo: boolean }>,
        finish: (responses: string[]) => void
      ) => void
    ): this
    on(event: 'ready' | 'close' | 'end', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
    on(event: string, listener: (...args: any[]) => void): this
  }
}
