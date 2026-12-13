import React, { useState } from 'react'
import {
  ArrowRight,
  Database,
  FolderSync,
  Plus,
  Server,
  Terminal
} from 'lucide-react'
import type { DbConnectionConfig, SessionConfig } from '@shared/types'
import { uid } from '../utils/format'
import { getEngineMeta } from '../utils/db-engines'

interface WelcomeViewProps {
  recentSessions: SessionConfig[]
  recentDbs: DbConnectionConfig[]
  onQuickConnect: (config: SessionConfig, saveToSidebar: boolean) => void
  onConnectSession: (session: SessionConfig) => void
  onConnectDb: (db: DbConnectionConfig) => void
  onNewSessionModal: () => void
  onNewDbModal: () => void
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  recentSessions,
  recentDbs,
  onQuickConnect,
  onConnectSession,
  onConnectDb,
  onNewSessionModal,
  onNewDbModal
}) => {
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [password, setPassword] = useState('')
  const [saveSession, setSaveSession] = useState(true)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanHost = host.trim()
    if (!cleanHost) return
    const now = Date.now()
    const cfg: SessionConfig = {
      id: uid('sess'),
      name: cleanHost,
      groupId: null,
      host: cleanHost,
      port: Number(port) || 22,
      username: username.trim() || 'root',
      authType: 'password',
      password,
      encode: 'utf-8',
      keepaliveInterval: 15000,
      readyTimeout: 20000,
      createdAt: now,
      updatedAt: now
    }
    onQuickConnect(cfg, saveSession)
  }

  return (
    <div className="welcome-view">
      <div className="welcome-card">
        <div className="welcome-hero">
          <h1 className="welcome-title">JShell 远程运维工作台</h1>
          <p className="welcome-subtitle">
            一体化整合 SSH 终端（Xshell）、SFTP 双栏传输（Xftp）与多引擎数据库管理（Navicat）。
          </p>
        </div>

        <form className="quick-connect-box" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>SSH 快速连接</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 27, fontSize: 12 }}
                onClick={onNewDbModal}
              >
                <Database size={13} color="var(--accent-hover)" />
                新建数据库连接
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ height: 27, fontSize: 12 }}
                onClick={onNewSessionModal}
              >
                <Plus size={13} />
                高级 SSH（私钥 / 跳板机 / 代理）
              </button>
            </div>
          </div>

          <div className="quick-connect-row">
            <input
              className="input"
              placeholder="主机地址 / IP"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              required
            />
            <input
              className="input"
              placeholder="端口"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
            />
            <input
              className="input"
              placeholder="用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <input
              className="input"
              type="password"
              placeholder="密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" style={{ height: 32 }}>
              连接
              <ArrowRight size={14} />
            </button>
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={saveSession}
              onChange={(e) => setSaveSession(e.target.checked)}
            />
            连接时保存到左侧主机树
          </label>
        </form>

        {(recentSessions.length > 0 || recentDbs.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
              最近连接
            </div>
            <div className="recent-grid">
              {recentSessions.slice(0, 3).map((s) => (
                <button
                  key={s.id}
                  className="recent-card"
                  onClick={() => onConnectSession(s)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Server size={13} color="var(--accent-hover)" />
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</span>
                  </div>
                  <span className="file-mono">
                    {s.username}@{s.host}:{s.port}
                  </span>
                </button>
              ))}
              {recentDbs.slice(0, 3).map((d) => (
                <button
                  key={d.id}
                  className="recent-card"
                  onClick={() => onConnectDb(d)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span className={`engine-pill ${d.engine}`}>
                      {getEngineMeta(d.engine).short}
                    </span>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{d.name}</span>
                  </div>
                  <span className="file-mono">
                    {d.host}:{d.port}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 10,
            paddingTop: 4
          }}
        >
          <div className="hop-card" style={{ gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Terminal size={14} color="var(--accent-hover)" />
              <span>SSH 终端 (Xshell)</span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              新旧算法自动回退、多跳跳板机、HTTP/SOCKS 代理与断线重连。
            </span>
          </div>
          <div className="hop-card" style={{ gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <FolderSync size={14} color="var(--accent-hover)" />
              <span>高速 SFTP (Xftp)</span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              独立传输通道 2 MiB 并发分块、双栏文件管理、在线编辑与权限修改。
            </span>
          </div>
          <div className="hop-card" style={{ gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <Database size={14} color="var(--accent-hover)" />
              <span>数据库管理 (Navicat)</span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              支持 MySQL / PG / Oracle / SQL Server / DB2 / Aurora / OceanBase / TDSQL / 达梦 / 人大金仓 / Redis。
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
