import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Table2,
  TableProperties,
  TerminalSquare,
  Trash2,
  Eraser
} from 'lucide-react'
import type {
  DbDatabaseInfo,
  DbTableInfo,
  OpenDbTab
} from '@shared/types'
import { DbTableDataView } from './DbTableDataView'
import { DbTableStructureView } from './DbTableStructureView'
import { DbQueryConsole } from './DbQueryConsole'
import { RedisWorkspace } from './RedisWorkspace'
import { formatBytes } from '../utils/format'
import { getEngineMeta } from '../utils/db-engines'

interface DbWorkspaceProps {
  tab: OpenDbTab
  active: boolean
  onReconnect: (tab: OpenDbTab) => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
}

export const DbWorkspace: React.FC<DbWorkspaceProps> = ({
  tab,
  active,
  onReconnect,
  onNotify
}) => {
  const isRedis = tab.engine === 'redis'
  const connected = tab.status === 'connected'

  const [mode, setMode] = useState<'explorer' | 'query'>('explorer')
  const [subView, setSubView] = useState<'data' | 'structure'>('data')

  const [databases, setDatabases] = useState<DbDatabaseInfo[]>([])
  const [expandedDbs, setExpandedDbs] = useState<Record<string, boolean>>({})
  const [tablesByDb, setTablesByDb] = useState<Record<string, DbTableInfo[]>>({})
  const [loadingDbs, setLoadingDbs] = useState(false)
  const [treeFilter, setTreeFilter] = useState('')

  const [selectedDb, setSelectedDb] = useState<string>(
    tab.config.database || (isRedis ? 'db0' : '')
  )
  const [selectedTable, setSelectedTable] = useState<string | null>(null)

  const [creatingDb, setCreatingDb] = useState(false)
  const [newDbName, setNewDbName] = useState('')

  const loadDatabases = useCallback(async () => {
    if (!connected) return
    setLoadingDbs(true)
    try {
      const list = await window.jshell.db.listDatabases(tab.tabId)
      setDatabases(list)
      if (!selectedDb && list.length > 0) {
        const preferred =
          list.find((d) => d.name === tab.config.database)?.name || list[0].name
        setSelectedDb(preferred)
      }
    } catch (err) {
      onNotify('error', `获取数据库列表失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setLoadingDbs(false)
    }
  }, [connected, tab.tabId, tab.config.database, selectedDb, onNotify])

  const loadTablesForDb = useCallback(
    async (dbName: string) => {
      if (!connected || isRedis) return
      try {
        const list = await window.jshell.db.listTables(tab.tabId, dbName)
        setTablesByDb((prev) => ({ ...prev, [dbName]: list }))
      } catch (err) {
        onNotify('error', `读取 ${dbName} 表列表失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [connected, isRedis, tab.tabId, onNotify]
  )

  useEffect(() => {
    if (connected) {
      void loadDatabases()
    }
  }, [connected, loadDatabases])

  const toggleDbNode = (dbName: string) => {
    setSelectedDb(dbName)
    if (isRedis) return
    const nextOpen = !expandedDbs[dbName]
    setExpandedDbs((prev) => ({ ...prev, [dbName]: nextOpen }))
    if (nextOpen && !tablesByDb[dbName]) {
      void loadTablesForDb(dbName)
    }
  }

  const handleCreateDb = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newDbName.trim()
    if (!clean) return
    try {
      await window.jshell.db.createDatabase(tab.tabId, clean)
      setNewDbName('')
      setCreatingDb(false)
      onNotify('success', `已创建数据库「${clean}」`)
      void loadDatabases()
    } catch (err) {
      onNotify('error', `创建数据库失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleDropTable = async (dbName: string, tbl: DbTableInfo) => {
    if (!window.confirm(`高危操作：确定永久删除表 ${dbName}.${tbl.name} 吗？`)) return
    try {
      await window.jshell.db.dropTable(tab.tabId, dbName, tbl.name)
      if (selectedDb === dbName && selectedTable === tbl.name) {
        setSelectedTable(null)
      }
      onNotify('success', `已删除表 ${dbName}.${tbl.name}`)
      void loadTablesForDb(dbName)
    } catch (err) {
      onNotify('error', `删除表失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleTruncateTable = async (dbName: string, tbl: DbTableInfo) => {
    if (!window.confirm(`确定清空表 ${dbName}.${tbl.name} 的全部数据吗？`)) return
    try {
      await window.jshell.db.truncateTable(tab.tabId, dbName, tbl.name)
      onNotify('success', `已清空表 ${dbName}.${tbl.name}`)
      void loadTablesForDb(dbName)
    } catch (err) {
      onNotify('error', `清空表失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const filterLower = treeFilter.trim().toLowerCase()

  const redisDbIndex = useMemo(() => {
    if (!selectedDb.startsWith('db')) return 0
    const n = Number(selectedDb.slice(2))
    return Number.isInteger(n) && n >= 0 ? n : 0
  }, [selectedDb])

  return (
    <div className={`tab-pane ${active ? '' : 'hidden'}`}>
      <div className="session-toolbar">
        <div className="toolbar-left">
          <span className={`status-dot ${tab.status}`} />
          <span className={`engine-pill ${tab.engine}`}>
            {getEngineMeta(tab.engine).short}
          </span>
          {tab.config.compatMode && (
            <span className="toolbar-badge">{tab.config.compatMode.toUpperCase()} 模式</span>
          )}
          <span className="toolbar-host">
            {tab.host}:{tab.port}
          </span>
          {tab.serverVersion && <span className="toolbar-badge">{tab.serverVersion}</span>}
          {tab.config.sshTunnel?.enabled && <span className="toolbar-badge">SSH 隧道</span>}
        </div>

        <div className="mode-switch">
          <button
            className={`mode-btn ${mode === 'explorer' ? 'active' : ''}`}
            onClick={() => setMode('explorer')}
          >
            <Table2 size={13} />
            {isRedis ? '键值管理' : '对象与数据'}
          </button>
          <button
            className={`mode-btn ${mode === 'query' ? 'active' : ''}`}
            onClick={() => setMode('query')}
          >
            <TerminalSquare size={13} />
            {isRedis ? '命令控制台' : 'SQL 查询控制台'}
          </button>
        </div>

        <div className="toolbar-right">
          <button
            className="icon-btn"
            onClick={() => onReconnect(tab)}
            title="重新连接数据库"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {!connected ? (
        <div className="file-pane-empty" style={{ marginTop: 80 }}>
          {tab.status === 'connecting' ? (
            '正在连接远程数据库...'
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <span style={{ color: '#f87171' }}>{tab.error || '数据库连接已断开'}</span>
              <button className="btn btn-primary" onClick={() => onReconnect(tab)}>
                <RefreshCw size={13} />
                重新连接
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="db-layout">
          {/* Navicat-style Physical / Logical Object Tree */}
          <aside className="db-object-tree">
            <div className="db-tree-header">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  {isRedis
                    ? '逻辑库列表'
                    : tab.engine === 'oracle' ||
                        tab.engine === 'dameng' ||
                        tab.engine === 'db2' ||
                        (tab.engine === 'oceanbase' && tab.config.compatMode === 'oracle')
                      ? '模式 Schema / 对象树'
                      : '数据库物理与逻辑树'}
                </span>
                <div style={{ display: 'flex', gap: 2 }}>
                  {tab.engine !== 'redis' &&
                    tab.engine !== 'oracle' &&
                    !(tab.engine === 'oceanbase' && tab.config.compatMode === 'oracle') && (
                    <button
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      onClick={() => setCreatingDb((v) => !v)}
                      title={
                        tab.engine === 'dameng' || tab.engine === 'db2'
                          ? '新建模式 (Schema)'
                          : '新建数据库'
                      }
                    >
                      <Plus size={13} />
                    </button>
                  )}
                  <button
                    className="icon-btn"
                    style={{ width: 24, height: 24 }}
                    onClick={() => {
                      void loadDatabases()
                      if (selectedDb && !isRedis) void loadTablesForDb(selectedDb)
                    }}
                    title="刷新对象树"
                  >
                    <RefreshCw size={12} className={loadingDbs ? 'spin' : ''} />
                  </button>
                </div>
              </div>

              {creatingDb && (
                <form onSubmit={handleCreateDb} style={{ display: 'flex', gap: 5 }}>
                  <input
                    className="input"
                    style={{ flex: 1, height: 26, fontSize: 12 }}
                    autoFocus
                    value={newDbName}
                    onChange={(e) => setNewDbName(e.target.value)}
                    placeholder="新数据库名"
                  />
                  <button type="submit" className="btn btn-primary" style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}>
                    创建
                  </button>
                </form>
              )}

              <div className="search-box">
                <Search size={12} />
                <input
                  style={{ height: 27, fontSize: 12 }}
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder={isRedis ? '筛选 db...' : '搜索库名或表名...'}
                />
              </div>
            </div>

            <div className="db-tree-scroll">
              {databases.map((db) => {
                const isExpanded = !!expandedDbs[db.name]
                const allObjs = tablesByDb[db.name] || []
                const filteredObjs = filterLower
                  ? allObjs.filter((t) => t.name.toLowerCase().includes(filterLower))
                  : allObjs

                if (
                  filterLower &&
                  !db.name.toLowerCase().includes(filterLower) &&
                  filteredObjs.length === 0
                ) {
                  return null
                }

                const tables = filteredObjs.filter((t) => t.type === 'table')
                const views = filteredObjs.filter((t) => t.type === 'view')

                return (
                  <div key={db.name}>
                    <div
                      className={`db-node-row ${selectedDb === db.name && (isRedis || !selectedTable) ? 'active' : ''}`}
                      onClick={() => toggleDbNode(db.name)}
                      title={
                        db.sizeBytes
                          ? `${db.name} (${formatBytes(db.sizeBytes)}${db.charset ? ` · ${db.charset}` : ''})`
                          : db.name
                      }
                    >
                      {!isRedis &&
                        (isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
                      <Database size={13} color="var(--accent-hover)" style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          fontWeight: 500
                        }}
                      >
                        {db.name}
                      </span>
                      <span className="db-node-meta">
                        {isRedis
                          ? `${db.keyCount ?? 0}`
                          : db.tableCount != null
                            ? `${db.tableCount}`
                            : db.sizeBytes
                              ? formatBytes(db.sizeBytes)
                              : ''}
                      </span>
                    </div>

                    {!isRedis && isExpanded && (
                      <div className="db-sub-list">
                        <div className="db-section-label">
                          <Table2 size={11} />
                          表 ({tables.length})
                        </div>
                        {tables.map((tbl) => {
                          const isCurrent = selectedDb === db.name && selectedTable === tbl.name
                          return (
                            <div
                              key={tbl.name}
                              className={`db-node-row ${isCurrent ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedDb(db.name)
                                setSelectedTable(tbl.name)
                                setSubView('data')
                                setMode('explorer')
                              }}
                              title={`${tbl.name}${tbl.comment ? ` — ${tbl.comment}` : ''}`}
                            >
                              <Table2 size={12} color="#60a5fa" style={{ flexShrink: 0 }} />
                              <span
                                className="file-mono"
                                style={{
                                  flex: 1,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  color: 'inherit'
                                }}
                              >
                                {tbl.name}
                              </span>
                              {tbl.rowCount != null && (
                                <span className="db-node-meta hide-on-hover">{tbl.rowCount}</span>
                              )}
                              <div className="row-hover-actions" onClick={(e) => e.stopPropagation()}>
                                <button
                                  className="icon-btn"
                                  style={{ width: 20, height: 20 }}
                                  onClick={() => {
                                    setSelectedDb(db.name)
                                    setSelectedTable(tbl.name)
                                    setSubView('structure')
                                    setMode('explorer')
                                  }}
                                  title="设计 / 查看结构 DDL"
                                >
                                  <TableProperties size={11} />
                                </button>
                                <button
                                  className="icon-btn"
                                  style={{ width: 20, height: 20 }}
                                  onClick={() => void handleTruncateTable(db.name, tbl)}
                                  title="清空表 (TRUNCATE)"
                                >
                                  <Eraser size={11} />
                                </button>
                                <button
                                  className="icon-btn danger"
                                  style={{ width: 20, height: 20 }}
                                  onClick={() => void handleDropTable(db.name, tbl)}
                                  title="删除表 (DROP)"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          )
                        })}

                        {views.length > 0 && (
                          <>
                            <div className="db-section-label" style={{ marginTop: 4 }}>
                              <Eye size={11} />
                              视图 ({views.length})
                            </div>
                            {views.map((v) => {
                              const isCurrent = selectedDb === db.name && selectedTable === v.name
                              return (
                                <div
                                  key={v.name}
                                  className={`db-node-row ${isCurrent ? 'active' : ''}`}
                                  onClick={() => {
                                    setSelectedDb(db.name)
                                    setSelectedTable(v.name)
                                    setSubView('data')
                                    setMode('explorer')
                                  }}
                                >
                                  <Eye size={12} color="#22d3ee" style={{ flexShrink: 0 }} />
                                  <span
                                    className="file-mono"
                                    style={{
                                      flex: 1,
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                      color: 'inherit'
                                    }}
                                  >
                                    {v.name}
                                  </span>
                                </div>
                              )
                            })}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </aside>

          {/* Main Right Content Pane */}
          <div className="db-main-pane">
            {mode === 'query' ? (
              <DbQueryConsole
                tabId={tab.tabId}
                engine={tab.engine}
                databases={databases}
                selectedDatabase={selectedDb}
                onSelectDatabase={setSelectedDb}
                onNotify={onNotify}
              />
            ) : isRedis ? (
              <RedisWorkspace
                tabId={tab.tabId}
                dbIndex={redisDbIndex}
                onNotify={onNotify}
                onChanged={() => void loadDatabases()}
              />
            ) : selectedDb && selectedTable ? (
              subView === 'structure' ? (
                <DbTableStructureView
                  tabId={tab.tabId}
                  database={selectedDb}
                  table={selectedTable}
                  onBackToData={() => setSubView('data')}
                  onNotify={onNotify}
                />
              ) : (
                <DbTableDataView
                  tabId={tab.tabId}
                  database={selectedDb}
                  table={selectedTable}
                  onOpenStructure={() => setSubView('structure')}
                  onNotify={onNotify}
                />
              )
            ) : (
              <div className="file-pane-empty" style={{ marginTop: 80 }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <Database size={32} color="var(--border-strong)" />
                  <div style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                    在左侧展开数据库并点击任意数据表，即可浏览与编辑数据（支持行内 CRUD、结构 DDL）
                  </div>
                  <button
                    className="btn btn-primary"
                    onClick={() => setMode('query')}
                  >
                    <TerminalSquare size={14} />
                    打开 SQL 查询控制台
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
