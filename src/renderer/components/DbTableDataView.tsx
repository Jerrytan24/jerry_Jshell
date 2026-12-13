import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  TableProperties,
  Trash2,
  X
} from 'lucide-react'
import type { DbColumnInfo, DbTableDataResult } from '@shared/types'

interface DbTableDataViewProps {
  tabId: string
  database: string
  table: string
  onOpenStructure: () => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
}

function parseInputValue(raw: string, col: DbColumnInfo): unknown {
  if (raw === '' && col.nullable) return null
  const t = col.dataType.toLowerCase()
  if (t.includes('int') || t.includes('decimal') || t.includes('numeric') || t.includes('float') || t.includes('double') || t.includes('number')) {
    if (raw.trim() === '') return null
    const num = Number(raw)
    if (!Number.isNaN(num)) return num
  }
  if (t === 'boolean' || t === 'bool') {
    if (raw.toLowerCase() === 'true' || raw === '1') return true
    if (raw.toLowerCase() === 'false' || raw === '0') return false
  }
  return raw
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export const DbTableDataView: React.FC<DbTableDataViewProps> = ({
  tabId,
  database,
  table,
  onOpenStructure,
  onNotify
}) => {
  const [data, setData] = useState<DbTableDataResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [orderBy, setOrderBy] = useState<string | undefined>(undefined)
  const [orderDir, setOrderDir] = useState<'ASC' | 'DESC'>('ASC')
  const [whereDraft, setWhereDraft] = useState('')
  const [appliedWhere, setAppliedWhere] = useState('')

  // Selection & inline editing (Navicat style)
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set())
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; col: string } | null>(null)
  const [cellDraft, setCellDraft] = useState('')
  const [pendingEdits, setPendingEdits] = useState<Record<number, Record<string, unknown>>>({})
  const [saving, setSaving] = useState(false)

  // Insert modal
  const [insertOpen, setInsertOpen] = useState(false)
  const [insertDraft, setInsertDraft] = useState<Record<string, string>>({})

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await window.jshell.db.getTableData({
        tabId,
        database,
        table,
        page,
        pageSize,
        orderBy,
        orderDir,
        whereClause: appliedWhere || undefined
      })
      setData(res)
      setSelectedRows(new Set())
      setPendingEdits({})
      setEditingCell(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [tabId, database, table, page, pageSize, orderBy, orderDir, appliedWhere])

  useEffect(() => {
    setPage(1)
    setOrderBy(undefined)
    setWhereDraft('')
    setAppliedWhere('')
  }, [database, table])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const pkColumns = useMemo(
    () => (data?.columns || []).filter((c) => c.isPrimaryKey),
    [data]
  )

  const buildRowLocator = (row: Record<string, unknown>): Record<string, unknown> => {
    if (pkColumns.length > 0) {
      const pk: Record<string, unknown> = {}
      for (const c of pkColumns) pk[c.name] = row[c.name]
      return pk
    }
    return { ...row }
  }

  const dirtyRowIndices = Object.keys(pendingEdits).map(Number)
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  const handleSort = (colName: string) => {
    if (orderBy === colName) {
      if (orderDir === 'ASC') setOrderDir('DESC')
      else setOrderBy(undefined)
    } else {
      setOrderBy(colName)
      setOrderDir('ASC')
    }
    setPage(1)
  }

  const startCellEdit = (rowIdx: number, col: DbColumnInfo) => {
    const row = data?.rows[rowIdx]
    if (!row) return
    const currentVal =
      pendingEdits[rowIdx] && col.name in pendingEdits[rowIdx]
        ? pendingEdits[rowIdx][col.name]
        : row[col.name]
    setEditingCell({ rowIdx, col: col.name })
    setCellDraft(currentVal === null || currentVal === undefined ? '' : String(currentVal))
  }

  const commitCellEdit = (col: DbColumnInfo, forceNull = false) => {
    if (!editingCell || !data) return
    const { rowIdx } = editingCell
    const orig = data.rows[rowIdx]?.[col.name]
    const nextVal = forceNull ? null : parseInputValue(cellDraft, col)

    setPendingEdits((prev) => {
      const next = { ...prev }
      const rowPatch = { ...(next[rowIdx] || {}) }
      if (nextVal === orig || (nextVal === null && (orig === null || orig === undefined))) {
        delete rowPatch[col.name]
      } else {
        rowPatch[col.name] = nextVal
      }
      if (Object.keys(rowPatch).length === 0) delete next[rowIdx]
      else next[rowIdx] = rowPatch
      return next
    })
    setEditingCell(null)
  }

  const handleSaveEdits = async () => {
    if (!data || dirtyRowIndices.length === 0) return
    setSaving(true)
    try {
      let updated = 0
      for (const idx of dirtyRowIndices) {
        const origRow = data.rows[idx]
        const changes = pendingEdits[idx]
        if (!origRow || !changes) continue
        const res = await window.jshell.db.updateRow({
          tabId,
          database,
          table,
          primaryKeys: buildRowLocator(origRow),
          changes
        })
        updated += res.affectedRows
      }
      onNotify('success', `已提交 ${dirtyRowIndices.length} 行修改（影响 ${updated} 条记录）`)
      await loadData()
    } catch (err) {
      onNotify('error', `保存修改失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteSelected = async () => {
    if (!data || selectedRows.size === 0) return
    if (!window.confirm(`确认从 ${database}.${table} 删除选中的 ${selectedRows.size} 行数据吗？`)) {
      return
    }
    try {
      const pkList = Array.from(selectedRows)
        .map((i) => data.rows[i])
        .filter(Boolean)
        .map(buildRowLocator)
      const res = await window.jshell.db.deleteRows({
        tabId,
        database,
        table,
        primaryKeysList: pkList
      })
      onNotify('success', `已删除 ${res.affectedRows} 行记录`)
      await loadData()
    } catch (err) {
      onNotify('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleInsertSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!data) return
    const values: Record<string, unknown> = {}
    for (const col of data.columns) {
      const raw = insertDraft[col.name]
      if (raw === undefined || raw === '') {
        if (col.isAutoIncrement || col.defaultValue !== null) continue
        if (col.nullable) values[col.name] = null
      } else {
        values[col.name] = parseInputValue(raw, col)
      }
    }
    try {
      await window.jshell.db.insertRow({ tabId, database, table, values })
      onNotify('success', '新增记录成功')
      setInsertOpen(false)
      setInsertDraft({})
      await loadData()
    } catch (err) {
      onNotify('error', `新增记录失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const exportCsv = () => {
    if (!data) return
    const header = data.columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(',')
    const lines = data.rows.map((r) =>
      data.columns
        .map((c) => {
          const v = r[c.name]
          if (v === null || v === undefined) return ''
          return `"${String(v).replace(/"/g, '""')}"`
        })
        .join(',')
    )
    downloadTextFile(`${table}.csv`, `\uFEFF${header}\n${lines.join('\n')}`, 'text/csv;charset=utf-8')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="db-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="file-mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
            {database}.{table}
          </span>
          <button
            className="btn btn-primary"
            style={{ height: 27, padding: '0 9px', fontSize: 12 }}
            onClick={() => {
              setInsertDraft({})
              setInsertOpen(true)
            }}
          >
            <Plus size={13} />
            新增行
          </button>
          {dirtyRowIndices.length > 0 && (
            <>
              <button
                className="btn btn-primary"
                style={{ height: 27, padding: '0 9px', fontSize: 12, background: '#16a34a' }}
                disabled={saving}
                onClick={handleSaveEdits}
              >
                <Save size={13} />
                保存修改 ({dirtyRowIndices.length})
              </button>
              <button
                className="btn btn-ghost"
                style={{ height: 27, padding: '0 8px', fontSize: 12 }}
                onClick={() => setPendingEdits({})}
              >
                <RotateCcw size={12} />
                撤销
              </button>
            </>
          )}
          <button
            className="btn btn-danger"
            style={{ height: 27, padding: '0 9px', fontSize: 12 }}
            disabled={selectedRows.size === 0}
            onClick={handleDeleteSelected}
          >
            <Trash2 size={12} />
            删除 ({selectedRows.size})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              setPage(1)
              setAppliedWhere(whereDraft)
            }}
            style={{ display: 'flex', alignItems: 'center', gap: 4 }}
          >
            <Filter size={13} color="var(--text-muted)" />
            <input
              className="mini-filter file-mono"
              style={{ width: 210, height: 27 }}
              value={whereDraft}
              onChange={(e) => setWhereDraft(e.target.value)}
              placeholder="WHERE 过滤，如 id > 10"
            />
            {appliedWhere && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setWhereDraft('')
                  setAppliedWhere('')
                }}
                title="清除筛选"
              >
                <X size={12} />
              </button>
            )}
          </form>

          <button
            className="btn btn-secondary"
            style={{ height: 27, padding: '0 9px', fontSize: 12 }}
            onClick={onOpenStructure}
          >
            <TableProperties size={13} />
            结构 / DDL
          </button>
          <button
            className="icon-btn"
            onClick={exportCsv}
            disabled={!data || data.rows.length === 0}
            title="导出当前页为 CSV"
          >
            <Download size={14} />
          </button>
          <button className="icon-btn" onClick={() => void loadData()} title="刷新数据">
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      <div className="data-grid-wrap">
        {error ? (
          <div className="file-pane-empty" style={{ color: '#f87171' }}>
            加载数据失败：{error}
          </div>
        ) : loading && !data ? (
          <div className="file-pane-empty">正在查询表数据...</div>
        ) : data ? (
          <table className="data-grid">
            <thead>
              <tr>
                <th style={{ width: 34, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={data.rows.length > 0 && selectedRows.size === data.rows.length}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedRows(new Set(data.rows.map((_, i) => i)))
                      } else {
                        setSelectedRows(new Set())
                      }
                    }}
                  />
                </th>
                {data.columns.map((col) => (
                  <th
                    key={col.name}
                    className="sortable"
                    onClick={() => handleSort(col.name)}
                    title={`${col.fullType}${col.comment ? ` — ${col.comment}` : ''}`}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {col.isPrimaryKey && <KeyRound size={11} color="#fbbf24" />}
                      <span>{col.name}</span>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 400 }}>
                        {col.dataType}
                      </span>
                      {orderBy === col.name &&
                        (orderDir === 'ASC' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={data.columns.length + 1} className="file-pane-empty">
                    暂无数据记录（双击单元格可编辑，点击上方「新增行」插入数据）
                  </td>
                </tr>
              ) : (
                data.rows.map((row, rowIdx) => {
                  const isSelected = selectedRows.has(rowIdx)
                  const rowEdits = pendingEdits[rowIdx] || {}
                  return (
                    <tr key={rowIdx} className={isSelected ? 'selected-row' : ''}>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            setSelectedRows((prev) => {
                              const next = new Set(prev)
                              if (e.target.checked) next.add(rowIdx)
                              else next.delete(rowIdx)
                              return next
                            })
                          }}
                        />
                      </td>
                      {data.columns.map((col) => {
                        const isDirty = col.name in rowEdits
                        const displayVal = isDirty ? rowEdits[col.name] : row[col.name]
                        const isEditing =
                          editingCell?.rowIdx === rowIdx && editingCell?.col === col.name

                        return (
                          <td
                            key={col.name}
                            className={isDirty ? 'dirty-cell' : ''}
                            onDoubleClick={() => startCellEdit(rowIdx, col)}
                            title={
                              displayVal === null || displayVal === undefined
                                ? 'NULL（双击编辑）'
                                : String(displayVal)
                            }
                          >
                            {isEditing ? (
                              <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                                <input
                                  className="cell-inline-input"
                                  autoFocus
                                  value={cellDraft}
                                  onChange={(e) => setCellDraft(e.target.value)}
                                  onBlur={() => commitCellEdit(col)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitCellEdit(col)
                                    if (e.key === 'Escape') setEditingCell(null)
                                  }}
                                />
                                {col.nullable && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost"
                                    style={{ height: 22, padding: '0 4px', fontSize: 10 }}
                                    onMouseDown={(e) => {
                                      e.preventDefault()
                                      commitCellEdit(col, true)
                                    }}
                                    title="设为 NULL"
                                  >
                                    NULL
                                  </button>
                                )}
                              </div>
                            ) : displayVal === null || displayVal === undefined ? (
                              <span className="null-badge">NULL</span>
                            ) : (
                              String(displayVal)
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        ) : null}
      </div>

      <div className="db-statusbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <span>
            共 <strong style={{ color: 'var(--text-primary)' }}>{data?.total ?? 0}</strong> 条记录
          </span>
          {data && <span>耗时 {data.executionMs} ms</span>}
          <span style={{ color: 'var(--text-muted)' }}>双击任意单元格即可行内编辑</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select
            className="drive-select"
            style={{ height: 24, fontSize: 11.5 }}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value))
              setPage(1)
            }}
          >
            {[50, 100, 200, 500].map((sz) => (
              <option key={sz} value={sz}>
                {sz} 条/页
              </option>
            ))}
          </select>
          <button
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <span className="file-mono">
            {page} / {totalPages}
          </span>
          <button
            className="icon-btn"
            style={{ width: 24, height: 24 }}
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {insertOpen && data && (
        <div className="modal-backdrop" onClick={() => setInsertOpen(false)}>
          <form
            className="modal-dialog"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleInsertSubmit}
          >
            <div className="modal-header">
              <span className="modal-title">新增记录 — {database}.{table}</span>
              <button type="button" className="icon-btn" onClick={() => setInsertOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              {data.columns.map((col) => (
                <div key={col.name} className="field">
                  <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      {col.isPrimaryKey ? '🔑 ' : ''}
                      {col.name}
                      {!col.nullable && !col.isAutoIncrement && col.defaultValue === null ? ' *' : ''}
                    </span>
                    <span className="file-mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {col.fullType}
                      {col.isAutoIncrement ? ' · 自增' : ''}
                      {col.defaultValue !== null ? ` · 默认 ${col.defaultValue}` : ''}
                    </span>
                  </label>
                  <input
                    className="input file-mono"
                    value={insertDraft[col.name] || ''}
                    onChange={(e) =>
                      setInsertDraft((prev) => ({ ...prev, [col.name]: e.target.value }))
                    }
                    placeholder={
                      col.isAutoIncrement
                        ? '自增字段可留空'
                        : col.nullable
                          ? '留空写入 NULL 或默认值'
                          : '必填'
                    }
                  />
                </div>
              ))}
            </div>
            <div className="modal-footer">
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                使用参数化 INSERT 安全写入
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setInsertOpen(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  插入记录
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
