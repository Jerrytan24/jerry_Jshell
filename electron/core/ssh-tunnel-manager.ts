/**
 * High-Performance SSH Port Forwarding & Dynamic SOCKS5 Tunnel Manager.
 * Implements Xshell SSH Tunneling:
 *   - Local Forwarding  (-L bindHost:bindPort -> destHost:destPort)
 *   - Remote Forwarding (-R bindHost:bindPort -> destHost:destPort)
 *   - Dynamic SOCKS5    (-D bindHost:bindPort, RFC 1928 IPv4/IPv6/Domain CONNECT)
 * All forwarded sockets enforce TCP_NODELAY for sub-millisecond tunnel latency.
 */
import net from 'node:net'
import type { Client as SshClient, ClientChannel } from 'ssh2'
import { openFastSocket } from './fast-socket'
import type { SshTunnelRule, SshTunnelRuntimeStatus } from '../../src/shared/types'

type TraceFn = (msg: string) => void

export class SshTunnelManager {
  private readonly client: SshClient
  private readonly trace: TraceFn
  private readonly servers: net.Server[] = []
  private readonly statuses = new Map<string, SshTunnelRuntimeStatus>()
  private readonly remoteRules = new Map<string, { rule: SshTunnelRule; status: SshTunnelRuntimeStatus }>()
  private closed = false

  constructor(client: SshClient, trace: TraceFn) {
    this.client = client
    this.trace = trace
  }

  async startRules(rules: SshTunnelRule[]): Promise<SshTunnelRuntimeStatus[]> {
    const enabled = (rules || []).filter((r) => r.enabled !== false && r.bindPort > 0)
    if (!enabled.length) return []

    const hasRemote = enabled.some((r) => r.type === 'remote')
    if (hasRemote) {
      this.attachRemoteHandler()
    }

    for (const rule of enabled) {
      if (rule.type === 'local') {
        await this.startLocalForward(rule)
      } else if (rule.type === 'dynamic') {
        await this.startDynamicSocks5(rule)
      } else if (rule.type === 'remote') {
        await this.startRemoteForward(rule)
      }
    }

    return this.getStatuses()
  }

  getStatuses(): SshTunnelRuntimeStatus[] {
    return Array.from(this.statuses.values()).map((s) => ({ ...s }))
  }

  private async startLocalForward(rule: SshTunnelRule): Promise<void> {
    const bindHost = rule.bindHost?.trim() || '127.0.0.1'
    const destHost = rule.destHost?.trim() || '127.0.0.1'
    const destPort = rule.destPort || 80
    const status: SshTunnelRuntimeStatus = {
      ruleId: rule.id,
      type: 'local',
      bindHost,
      bindPort: rule.bindPort,
      destHost,
      destPort,
      active: false,
      connections: 0
    }
    this.statuses.set(rule.id, status)

    const server = net.createServer((socket) => {
      socket.setNoDelay(true)
      if (this.closed) {
        socket.destroy()
        return
      }
      status.connections++
      this.client.forwardOut(
        socket.remoteAddress || '127.0.0.1',
        socket.remotePort || 0,
        destHost,
        destPort,
        (err, stream) => {
          if (err || !stream) {
            status.connections = Math.max(0, status.connections - 1)
            socket.destroy()
            return
          }
          socket.pipe(stream).pipe(socket)
          const done = () => {
            status.connections = Math.max(0, status.connections - 1)
            socket.destroy()
            stream.destroy()
          }
          socket.once('close', done)
          stream.once('close', done)
          socket.on('error', done)
          stream.on('error', done)
        }
      )
    })

    await new Promise<void>((resolve) => {
      server.once('error', (err) => {
        status.error = err.message
        this.trace(`本地转发 (-L ${bindHost}:${rule.bindPort}) 启动失败: ${err.message}`)
        resolve()
      })
      server.listen(rule.bindPort, bindHost, () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') status.bindPort = addr.port
        status.active = true
        this.servers.push(server)
        this.trace(`本地转发已启动: ${bindHost}:${status.bindPort} -> ${destHost}:${destPort}`)
        resolve()
      })
    })
  }

  private async startDynamicSocks5(rule: SshTunnelRule): Promise<void> {
    const bindHost = rule.bindHost?.trim() || '127.0.0.1'
    const status: SshTunnelRuntimeStatus = {
      ruleId: rule.id,
      type: 'dynamic',
      bindHost,
      bindPort: rule.bindPort,
      active: false,
      connections: 0
    }
    this.statuses.set(rule.id, status)

    const server = net.createServer((socket) => {
      socket.setNoDelay(true)
      if (this.closed) {
        socket.destroy()
        return
      }
      this.handleSocks5Client(socket, status)
    })

    await new Promise<void>((resolve) => {
      server.once('error', (err) => {
        status.error = err.message
        this.trace(`动态 SOCKS5 (-D ${bindHost}:${rule.bindPort}) 启动失败: ${err.message}`)
        resolve()
      })
      server.listen(rule.bindPort, bindHost, () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') status.bindPort = addr.port
        status.active = true
        this.servers.push(server)
        this.trace(`动态 SOCKS5 隧道已启动: socks5://${bindHost}:${status.bindPort}`)
        resolve()
      })
    })
  }

  private handleSocks5Client(socket: net.Socket, status: SshTunnelRuntimeStatus): void {
    let stage: 'greeting' | 'request' | 'streaming' = 'greeting'
    let buf = Buffer.alloc(0)

    const onData = (chunk: Buffer) => {
      if (stage === 'streaming') return
      buf = Buffer.concat([buf, chunk])

      if (stage === 'greeting') {
        if (buf.length < 2) return
        if (buf[0] !== 0x05) {
          socket.destroy()
          return
        }
        const nMethods = buf[1]
        if (buf.length < 2 + nMethods) return
        buf = buf.subarray(2 + nMethods)
        stage = 'request'
        // Version 5, No authentication required (0x00)
        socket.write(Buffer.from([0x05, 0x00]))
        if (buf.length === 0) return
      }

      if (stage === 'request') {
        if (buf.length < 4) return
        const ver = buf[0]
        const cmd = buf[1]
        const atyp = buf[3]
        if (ver !== 0x05 || cmd !== 0x01) {
          socket.end(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
          return
        }

        let targetHost = ''
        let offset = 4
        if (atyp === 0x01) {
          if (buf.length < 10) return
          targetHost = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`
          offset = 8
        } else if (atyp === 0x03) {
          if (buf.length < 5) return
          const len = buf[4]
          if (buf.length < 5 + len + 2) return
          targetHost = buf.subarray(5, 5 + len).toString('utf8')
          offset = 5 + len
        } else if (atyp === 0x04) {
          if (buf.length < 22) return
          const parts: string[] = []
          for (let i = 0; i < 16; i += 2) {
            parts.push(buf.readUInt16BE(4 + i).toString(16))
          }
          targetHost = parts.join(':')
          offset = 20
        } else {
          socket.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
          return
        }

        const targetPort = buf.readUInt16BE(offset)
        const leftover = buf.subarray(offset + 2)
        stage = 'streaming'
        socket.removeListener('data', onData)

        status.connections++
        this.client.forwardOut(
          socket.remoteAddress || '127.0.0.1',
          socket.remotePort || 0,
          targetHost,
          targetPort,
          (err, stream) => {
            if (err || !stream) {
              status.connections = Math.max(0, status.connections - 1)
              socket.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
              return
            }
            socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]))
            if (leftover.length > 0) stream.write(leftover)
            socket.pipe(stream).pipe(socket)
            const done = () => {
              status.connections = Math.max(0, status.connections - 1)
              socket.destroy()
              stream.destroy()
            }
            socket.once('close', done)
            stream.once('close', done)
            socket.on('error', done)
            stream.on('error', done)
          }
        )
      }
    }

    socket.on('data', onData)
    socket.on('error', () => socket.destroy())
  }

  private attachRemoteHandler(): void {
    ;(this.client as unknown as {
      on: (
        event: 'tcp connection',
        cb: (
          info: { destIP: string; destPort: number; srcIP: string; srcPort: number },
          accept: () => ClientChannel,
          reject: () => void
        ) => void
      ) => void
    }).on('tcp connection', async (info, accept, reject) => {
      const entry = this.remoteRules.get(`${info.destPort}`)
      if (!entry || this.closed) {
        reject()
        return
      }
      const { rule, status } = entry
      const destHost = rule.destHost?.trim() || '127.0.0.1'
      const destPort = rule.destPort || 80
      try {
        const { socket } = await openFastSocket({ host: destHost, port: destPort, timeoutMs: 5000 })
        const stream = accept()
        status.connections++
        stream.pipe(socket).pipe(stream)
        const done = () => {
          status.connections = Math.max(0, status.connections - 1)
          socket.destroy()
          stream.destroy()
        }
        socket.once('close', done)
        stream.once('close', done)
        socket.on('error', done)
        stream.on('error', done)
      } catch {
        reject()
      }
    })
  }

  private async startRemoteForward(rule: SshTunnelRule): Promise<void> {
    const bindHost = rule.bindHost?.trim() || '127.0.0.1'
    const destHost = rule.destHost?.trim() || '127.0.0.1'
    const destPort = rule.destPort || 80
    const status: SshTunnelRuntimeStatus = {
      ruleId: rule.id,
      type: 'remote',
      bindHost,
      bindPort: rule.bindPort,
      destHost,
      destPort,
      active: false,
      connections: 0
    }
    this.statuses.set(rule.id, status)

    await new Promise<void>((resolve) => {
      ;(this.client as unknown as {
        forwardIn: (
          addr: string,
          port: number,
          cb: (err: Error | undefined, port?: number) => void
        ) => void
      }).forwardIn(bindHost, rule.bindPort, (err, boundPort) => {
        if (err) {
          status.error = err.message
          this.trace(`远程转发 (-R ${bindHost}:${rule.bindPort}) 启动失败: ${err.message}`)
          resolve()
          return
        }
        status.bindPort = boundPort || rule.bindPort
        status.active = true
        this.remoteRules.set(`${status.bindPort}`, { rule, status })
        this.trace(`远程转发已启动: 远端 ${bindHost}:${status.bindPort} -> 本地 ${destHost}:${destPort}`)
        resolve()
      })
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const s of this.servers) {
      try {
        s.close()
      } catch {
        // ignore
      }
    }
    this.servers.length = 0
    for (const status of this.statuses.values()) {
      status.active = false
    }
    this.remoteRules.clear()
  }
}
