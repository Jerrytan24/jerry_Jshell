/**
 * HTTP/HTTPS CONNECT & SOCKS4/5 proxy socket builder.
 * Adapted from electerm/src/app/server/socks.js (MIT License).
 */
import http from 'node:http'
import https from 'node:https'
import { isIP, Socket } from 'node:net'
import { SocksClient } from 'socks'
import type { ProxyConfig } from '../../src/shared/types'

function plainHostname(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/, '$1')
}

function proxyAddress(hostname: string): { ipaddress: string } | { host: string } {
  const addr = plainHostname(hostname)
  return isIP(addr) ? { ipaddress: addr } : { host: addr }
}

export async function openProxySocket(
  targetHost: string,
  targetPort: number,
  proxy: ProxyConfig,
  timeout = 20000
): Promise<Socket> {
  if (!proxy || proxy.type === 'none' || !proxy.host || !proxy.port) {
    throw new Error('无效的代理配置')
  }

  if (proxy.type === 'http' || proxy.type === 'https') {
    const requester = proxy.type === 'https' ? https.request : http.request
    return new Promise<Socket>((resolve, reject) => {
      const headers: Record<string, string> = {}
      if (proxy.username) {
        const token = Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')
        headers['Proxy-Authorization'] = `Basic ${token}`
      }

      const req = requester({
        agent: false,
        hostname: plainHostname(proxy.host!),
        port: proxy.port,
        path: `${targetHost}:${targetPort}`,
        method: 'CONNECT',
        timeout,
        headers
      })

      req.on('error', (err) => reject(new Error(`代理连接失败: ${err.message}`)))
      req.on('timeout', () => {
        req.destroy()
        reject(new Error('代理连接超时'))
      })
      req.on('connect', (res, socket) => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          socket.setNoDelay(true)
          socket.setKeepAlive(true, 15000)
          resolve(socket)
        } else {
          socket.destroy()
          reject(new Error(`代理拒绝连接 (HTTP ${res.statusCode})`))
        }
      })
      req.end()
    })
  }

  const socksType = proxy.type === 'socks5' ? 5 : 4
  const result = await SocksClient.createConnection({
    proxy: {
      ...proxyAddress(proxy.host),
      port: proxy.port,
      type: socksType,
      userId: proxy.username || undefined,
      password: proxy.password || undefined
    },
    command: 'connect',
    timeout,
    destination: {
      host: targetHost,
      port: targetPort
    }
  })

  result.socket.setNoDelay(true)
  result.socket.setKeepAlive(true, 15000)
  return result.socket
}
