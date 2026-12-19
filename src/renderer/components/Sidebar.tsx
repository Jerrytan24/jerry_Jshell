import React, { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Database,
  Folder,
  FolderPlus,
  Plus,
  Search,
  Server,
  Pencil,
  Trash2,
  Download,
  Upload,
  Settings,
  CopyPlus,
  Play,
  ArrowUpCircle
} from 'lucide-react'
import type { DbConnectionConfig, SessionConfig, SessionGroup } from '@shared/types'
import { getEngineMeta } from '../utils/db-engines'
import { getProtocolMeta } from '../utils/device-profiles'

interface SidebarProps {
  mode: 'ssh' | 'db'
  onChangeMode: (mode: 'ssh' | 'db') => void
  groups: SessionGroup[]
  sessions: SessionConfig[]
  dbConnections: DbConnectionConfig[]
  activeSessionConfigId?: string
  activeDbConnectionId?: string
  onConnect: (session: SessionConfig) => void
  onCreateSession: (groupId?: string | null) => void
  onEditSession: (session: SessionConfig) => void
  onDuplicateSession: (session: SessionConfig) => void
  onDeleteSession: (session: SessionConfig) => void
  onConnectDb: (db: DbConnectionConfig) => void
  onCreateDb: (groupId?: string | null) => void
  onEditDb: (db: DbConnectionConfig) => void
  onDuplicateDb: (db: DbConnectionConfig) => void
  onDeleteDb: (db: DbConnectionConfig) => void
  onCreateGroup: (name: string) => void
  onRenameGroup: (group: SessionGroup, newName: string) => void
  onDeleteGroup: (group: SessionGroup) => void
  onExport: () => void
  onImport: () => void
  onOpenSettings: () => void
  onOpenUpdater: () => void
  hasUpdate?: boolean
  appVersion?: string
}

export const Sidebar: React.FC<SidebarProps> = ({
  mode,
  onChangeMode,
  groups,
  sessions,
  dbConnections,
  activeSessionConfigId,
  activeDbConnectionId,
  onConnect,
  onCreateSession,
  onEditSession,
  onDuplicateSession,
  onDeleteSession,
  onConnectDb,
  onCreateDb,
  onEditDb,
  onDuplicateDb,
  onDeleteDb,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onExport,
  onImport,
  onOpenSettings,
  onOpenUpdater,
  hasUpdate,
  appVersion
}) => {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [addingGroup, setAddingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')

  const normalizedQuery = query.trim().toLowerCase()

  const filteredSessions = useMemo(() => {
    if (!normalizedQuery) return sessions
    return sessions.filter((s) =>
      `${s.name} ${s.host} ${s.username} ${s.notes || ''}`
        .toLowerCase()
        .includes(normalizedQuery)
    )
  }, [sessions, normalizedQuery])

  const filteredDbs = useMemo(() => {
    if (!normalizedQuery) return dbConnections
    return dbConnections.filter((d) =>
      `${d.name} ${d.engine} ${d.host} ${d.database || ''} ${d.notes || ''}`
        .toLowerCase()
        .includes(normalizedQuery)
    )
  }, [dbConnections, normalizedQuery])

  const groupedSsh = useMemo(() => {
    const map = new Map<string | null, SessionConfig[]>()
    map.set(null, [])
    for (const g of groups) map.set(g.id, [])
    for (const s of filteredSessions) {
      const key = s.groupId && map.has(s.groupId) ? s.groupId : null
      map.get(key)!.push(s)
    }
    return map
  }, [groups, filteredSessions])

  const groupedDb = useMemo(() => {
    const map = new Map<string | null, DbConnectionConfig[]>()
    map.set(null, [])
    for (const g of groups) map.set(g.id, [])
    for (const d of filteredDbs) {
      const key = d.groupId && map.has(d.groupId) ? d.groupId : null
      map.get(key)!.push(d)
    }
    return map
  }, [groups, filteredDbs])

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const submitNewGroup = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newGroupName.trim()
    if (trimmed) onCreateGroup(trimmed)
    setNewGroupName('')
    setAddingGroup(false)
  }

  const submitRenameGroup = (group: SessionGroup) => {
    const trimmed = renameValue.trim()
    if (trimmed && trimmed !== group.name) onRenameGroup(group, trimmed)
    setRenamingGroupId(null)
  }

  const renderSessionRow = (session: SessionConfig) => {
    const isActive = activeSessionConfigId === session.id
    const protoMeta = getProtocolMeta(session.protocol)
    const isSerial = session.protocol === 'serial'
    const subtitle = isSerial
      ? `${session.serial?.portPath || session.host} · ${session.serial?.baudRate || 9600}bps`
      : `${session.username ? `${session.username}@` : ''}${session.host}${session.port && session.port !== protoMeta.defaultPort ? `:${session.port}` : ''}`

    return (
      <div
        key={session.id}
        className={`session-item ${isActive ? 'active' : ''}`}
        onDoubleClick={() => onConnect(session)}
        title={`双击连接 [${protoMeta.label}] ${subtitle}`}
      >
        <span
          className="proto-pill"
          style={{
            color: session.colorTag || protoMeta.color,
            background: session.colorTag ? `${session.colorTag}22` : protoMeta.bg
          }}
        >
          {protoMeta.short}
        </span>
        <div className="session-meta">
          <div className="session-name">{session.name}</div>
          <div className="session-host">{subtitle}</div>
        </div>
        <div className="row-hover-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" onClick={() => onConnect(session)} title="连接">
            <Play size={12} />
          </button>
          <button className="icon-btn" onClick={() => onEditSession(session)} title="编辑">
            <Pencil size={12} />
          </button>
          <button className="icon-btn" onClick={() => onDuplicateSession(session)} title="复制">
            <CopyPlus size={12} />
          </button>
          <button className="icon-btn danger" onClick={() => onDeleteSession(session)} title="删除">
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    )
  }

  const renderDbRow = (db: DbConnectionConfig) => {
    const isActive = activeDbConnectionId === db.id
    return (
      <div
        key={db.id}
        className={`session-item ${isActive ? 'active' : ''}`}
        onDoubleClick={() => onConnectDb(db)}
        title={`双击连接 [${db.engine.toUpperCase()}] ${db.host}:${db.port}`}
      >
        <span className={`engine-pill ${db.engine}`}>
          {getEngineMeta(db.engine).short}
        </span>
        <div className="session-meta">
          <div className="session-name">{db.name}</div>
          <div className="session-host">
            {db.host}:{db.port}
            {db.sshTunnel?.enabled ? ' · SSH' : ''}
          </div>
        </div>
        <div className="row-hover-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" onClick={() => onConnectDb(db)} title="连接">
            <Play size={12} />
          </button>
          <button className="icon-btn" onClick={() => onEditDb(db)} title="编辑">
            <Pencil size={12} />
          </button>
          <button className="icon-btn" onClick={() => onDuplicateDb(db)} title="复制">
            <CopyPlus size={12} />
          </button>
          <button className="icon-btn danger" onClick={() => onDeleteDb(db)} title="删除">
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    )
  }

  const ungroupedSsh = groupedSsh.get(null) || []
  const ungroupedDb = groupedDb.get(null) || []

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="sidebar-mode-tabs">
          <button
            className={`sidebar-mode-btn ${mode === 'ssh' ? 'active' : ''}`}
            onClick={() => onChangeMode('ssh')}
          >
            <Server size={13} />
            主机 SSH ({sessions.length})
          </button>
          <button
            className={`sidebar-mode-btn ${mode === 'db' ? 'active' : ''}`}
            onClick={() => onChangeMode('db')}
          >
            <Database size={13} />
            数据库 ({dbConnections.length})
          </button>
        </div>

        <div className="sidebar-actions-row">
          <button
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() => (mode === 'ssh' ? onCreateSession(null) : onCreateDb(null))}
          >
            <Plus size={14} />
            {mode === 'ssh' ? '新建主机' : '新建数据库'}
          </button>
          <button
            className="btn btn-secondary"
            style={{ padding: '0 9px' }}
            onClick={() => setAddingGroup((v) => !v)}
            title="新建分组"
          >
            <FolderPlus size={14} />
          </button>
        </div>

        <div className="search-box">
          <Search size={13} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={mode === 'ssh' ? '搜索主机、IP、用户名...' : '搜索数据库名、引擎、IP...'}
          />
        </div>

        {addingGroup && (
          <form onSubmit={submitNewGroup} style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              style={{ flex: 1, height: 28, fontSize: 12 }}
              autoFocus
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="输入分组名称后回车"
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAddingGroup(false)
              }}
            />
            <button type="submit" className="btn btn-primary" style={{ height: 28, padding: '0 10px' }}>
              添加
            </button>
          </form>
        )}
      </div>

      <div className="sidebar-tree">
        {groups.map((group) => {
          const sshList = groupedSsh.get(group.id) || []
          const dbList = groupedDb.get(group.id) || []
          const count = mode === 'ssh' ? sshList.length : dbList.length
          const isCollapsed = !normalizedQuery && !!collapsed[group.id]

          return (
            <div key={group.id} className="group-block">
              <div className="group-row" onClick={() => toggleGroup(group.id)}>
                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                <Folder size={13} color="var(--folder)" />
                {renamingGroupId === group.id ? (
                  <input
                    className="input"
                    style={{ flex: 1, height: 22, fontSize: 12, padding: '0 6px' }}
                    autoFocus
                    value={renameValue}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => submitRenameGroup(group)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitRenameGroup(group)
                      if (e.key === 'Escape') setRenamingGroupId(null)
                    }}
                  />
                ) : (
                  <span className="group-name">{group.name}</span>
                )}
                <span className="group-count">{count}</span>
                <div className="row-hover-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => (mode === 'ssh' ? onCreateSession(group.id) : onCreateDb(group.id))}
                    title={mode === 'ssh' ? '在此分组下新建主机' : '在此分组下新建数据库'}
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={() => {
                      setRenamingGroupId(group.id)
                      setRenameValue(group.name)
                    }}
                    title="重命名分组"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    className="icon-btn danger"
                    style={{ width: 22, height: 22 }}
                    onClick={() => onDeleteGroup(group)}
                    title="删除分组"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>

              {!isCollapsed && count > 0 && (
                <div className="session-list">
                  {mode === 'ssh' ? sshList.map(renderSessionRow) : dbList.map(renderDbRow)}
                </div>
              )}
            </div>
          )
        })}

        {mode === 'ssh' && ungroupedSsh.length > 0 && (
          <div className="group-block" style={{ marginTop: 6 }}>
            <div className="group-row" style={{ cursor: 'default', color: 'var(--text-muted)' }}>
              <span className="group-name">未分组</span>
              <span className="group-count">{ungroupedSsh.length}</span>
            </div>
            <div className="session-list" style={{ paddingLeft: 4 }}>
              {ungroupedSsh.map(renderSessionRow)}
            </div>
          </div>
        )}

        {mode === 'db' && ungroupedDb.length > 0 && (
          <div className="group-block" style={{ marginTop: 6 }}>
            <div className="group-row" style={{ cursor: 'default', color: 'var(--text-muted)' }}>
              <span className="group-name">未分组</span>
              <span className="group-count">{ungroupedDb.length}</span>
            </div>
            <div className="session-list" style={{ paddingLeft: 4 }}>
              {ungroupedDb.map(renderDbRow)}
            </div>
          </div>
        )}

        {mode === 'ssh' && sessions.length === 0 && (
          <div className="file-pane-empty" style={{ padding: '28px 12px' }}>
            暂无保存的 SSH 主机
            <br />
            点击上方「新建主机」或使用右侧快速连接
          </div>
        )}

        {mode === 'db' && dbConnections.length === 0 && (
          <div className="file-pane-empty" style={{ padding: '28px 12px' }}>
            暂无保存的数据库连接
            <br />
            支持 MySQL / PG / Oracle / SQL Server / DB2 / Aurora / OceanBase / TDSQL / 达梦 / 金仓 / Redis
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <button className="icon-btn" onClick={onImport} title="导入配置 JSON">
            <Upload size={14} />
          </button>
          <button className="icon-btn" onClick={onExport} title="导出配置 JSON（自动脱敏）">
            <Download size={14} />
          </button>
          <button
            className="btn btn-ghost"
            style={{
              height: 26,
              padding: '0 7px',
              fontSize: 11.5,
              color: hasUpdate ? 'var(--accent-hover)' : 'var(--text-muted)'
            }}
            onClick={onOpenUpdater}
            title="检查 GitHub Release 新版本"
          >
            <ArrowUpCircle size={13} />
            {hasUpdate ? '有新版' : `v${appVersion || '0.1.0'}`}
          </button>
        </div>
        <button
          className="btn btn-ghost"
          style={{ height: 26, padding: '0 8px', fontSize: 12 }}
          onClick={onOpenSettings}
        >
          <Settings size={13} />
          设置
        </button>
      </div>
    </aside>
  )
}
