/**
 * Local TCP port forwarding over JShell's SSH2 engine for tunneling database connections.
 */
import net from 'node:net'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  canRetryWithLegacyAlgorithms,
  getDefaultAlgorithms,
  getLegacyAlgorithms
} from '../ssh-algorithms'
import type { DbSshTunnelConfig, SessionConfig } from '../../../src/shared/types'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Client } = require('@electerm/ssh2') as typeof import('ssh2')
import type { Client as SshClient, ConnectConfig } from 'ssh2'

export interface ActiveSshTunnel {
  localHost: string
  localPort: number
  close: () => Promise<void>
}

function expandHome(p: string): string {
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2))
  }
  return p
}

async function connectTunnelSsh(
  tunnel: DbSshTunnelConfig,
  savedSessions: SessionConfig[]
): Promise<SshClient> {
  let host = tunnel.host?.trim() || ''
  let port = tunnel.port || 22
  let username = tunnel.username?.trim() || 'root'
  let authType = tunnel.authType || 'password'
  let password = tunnel.password
  let privateKeyPath = tunnel.privateKeyPath
  let privateKey: string | Buffer | undefined
  let passphrase = tunnel.passphrase

  if (tunnel.sshSessionId) {
    const matched = savedSessions.find((s) => s.id === tunnel.sshSessionId)
    if (!matched) {
      throw new Error('所选 SSH 隧道会话不存在，请重新选择')
    }
    host = matched.host
    port = matched.port || 22
    username = matched.username
    authType = matched.authType
    password = matched.password
    privateKeyPath = matched.privateKeyPath
    privateKey = matched.privateKey
    passphrase = matched.passphrase
  }

  if (!host) {
    throw new Error('请填写 SSH 隧道主机地址或选择已保存的 SSH 会话')
  }

  if (authType === 'privateKey' && !privateKey && privateKeyPath) {
    privateKey = await fs.readFile(expandHome(privateKeyPath.trim()))
  }

  const attempt = (legacy: boolean) =>
    new Promise<SshClient>((resolve, reject) => {
      const client = new Client()
      let settled = false
      const fail = (err: Error) => {
        if (settled) return
        settled = true
        try {
          client.end()
        } catch {
          // ignore
        }
        reject(err)
      }

      const cfg: ConnectConfig = {
        host,
        port,
        username,
        readyTimeout: 20000,
        keepaliveInterval: 15000,
        tryKeyboard: true,
        algorithms: (legacy
          ? getLegacyAlgorithms()
          : getDefaultAlgorithms()) as ConnectConfig['algorithms']
      }
      if (authType === 'privateKey') {
        cfg.privateKey = privateKey
        if (passphrase) cfg.passphrase = passphrase
      } else if (authType === 'agent') {
        cfg.agent =
          process.env.SSH_AUTH_SOCK ||
          (process.platform === 'win32' ? 'pageant' : undefined)
      } else {
        cfg.password = password || ''
      }

      client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => {
        finish(prompts.map(() => password || ''))
      })
      client.on('ready', () => {
        if (settled) return
        settled = true
        resolve(client)
      })
      client.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))))
      client.on('close', () => {
        if (!settled) fail(new Error('SSH 隧道握手失败'))
      })
      client.connect(cfg)
    })

  try {
    return await attempt(false)
  } catch (err) {
    if (canRetryWithLegacyAlgorithms(err)) {
      return attempt(true)
    }
    throw err
  }
}

export async function openDbSshTunnel(
  targetHost: string,
  targetPort: number,
  tunnel: DbSshTunnelConfig,
  savedSessions: SessionConfig[]
): Promise<ActiveSshTunnel> {
  const sshClient = await connectTunnelSsh(tunnel, savedSessions)
  const sockets = new Set<net.Socket>()

  const server = net.createServer((localSocket) => {
    sockets.add(localSocket)
    localSocket.on('close', () => sockets.delete(localSocket))

    sshClient.forwardOut('127.0.0.1', 0, targetHost, targetPort, (err, stream) => {
      if (err) {
        localSocket.destroy()
        return
      }
      localSocket.pipe(stream).pipe(localSocket)
      stream.on('error', () => localSocket.destroy())
      localSocket.on('error', () => stream.destroy())
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    server.close()
    sshClient.end()
    throw new Error('无法分配本地 SSH 隧道监听端口')
  }

  return {
    localHost: '127.0.0.1',
    localPort: addr.port,
    close: async () => {
      for (const s of sockets) {
        try {
          s.destroy()
        } catch {
          // ignore
        }
      }
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      try {
        sshClient.end()
      } catch {
        // ignore
      }
    }
  }
}
