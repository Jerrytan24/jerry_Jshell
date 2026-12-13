import React, { useMemo, useState } from 'react'
import {
  ArrowUp,
  Download,
  File,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Link2,
  Pencil,
  RefreshCw,
  Shield,
  Trash2,
  Upload
} from 'lucide-react'
import type { FileEntry } from '@shared/types'
import { formatBytes, formatTime } from '../utils/format'

interface FilePaneProps {
  mode: 'local' | 'remote'
  currentPath: string
  entries: FileEntry[]
  loading: boolean
  error?: string | null
  showHidden: boolean
  roots?: string[]
  disabled?: boolean
  onNavigate: (nextPath: string) => void
  onGoUp: () => void
  onGoHome: () => void
  onRefresh: () => void
  onCreateFolder: (name: string) => Promise<void>
  onCreateFile?: (name: string) => Promise<void>
  onRename: (entry: FileEntry, newName: string) => Promise<void>
  onDelete: (entry: FileEntry) => Promise<void>
  onTransfer: (entry: FileEntry) => void
  onEditRemote?: (entry: FileEntry) => void
  onChmodRemote?: (entry: FileEntry) => void
  onUploadFromDialog?: () => void
  onDropLocalFiles?: (filePaths: string[]) => void
  onOpenExplorer?: (entryPath: string) => void
}

export const FilePane: React.FC<FilePaneProps> = ({
  mode,
  currentPath,
  entries,
  loading,
  error,
  showHidden,
  roots,
  disabled,
  onNavigate,
  onGoUp,
  onGoHome,
  onRefresh,
  onCreateFolder,
  onCreateFile,
  onRename,
  onDelete,
  onTransfer,
  onEditRemote,
  onChmodRemote,
  onUploadFromDialog,
  onDropLocalFiles,
  onOpenExplorer
}) => {
  const [pathDraft, setPathDraft] = useState(currentPath)
  const [filter, setFilter] = useState('')
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [creatingKind, setCreatingKind] = useState<'dir' | 'file' | null>(null)
  const [creatingName, setCreatingName] = useState('')
  const [renamingEntry, setRenamingEntry] = useState<FileEntry | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [dragOver, setDragOver] = useState(false)

  React.useEffect(() => {
    setPathDraft(currentPath)
  }, [currentPath])

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return entries.filter((item) => {
      if (!showHidden && item.isHidden) return false
      if (q && !item.name.toLowerCase().includes(q)) return false
      return true
    })
  }, [entries, showHidden, filter])

  const handlePathSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = pathDraft.trim()
    if (clean) onNavigate(clean)
  }

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = creatingName.trim()
    if (!name) return
    const kind = creatingKind
    setCreatingKind(null)
    setCreatingName('')
    if (kind === 'dir') {
      await onCreateFolder(name)
    } else if (kind === 'file' && onCreateFile) {
      await onCreateFile(name)
    }
  }

  const handleRenameSubmit = async () => {
    if (!renamingEntry) return
    const next = renameDraft.trim()
    const target = renamingEntry
    setRenamingEntry(null)
    if (next && next !== target.name) {
      await onRename(target, next)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    if (mode !== 'remote' || !onDropLocalFiles || disabled) return
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files || [])
    const paths = files
      .map((f) => (f as File & { path?: string }).path)
      .filter((p): p is string => Boolean(p))
    if (paths.length > 0) {
      onDropLocalFiles(paths)
    }
  }

  return (
    <div
      className={`file-pane ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (mode === 'remote' && !disabled && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="file-pane-header">
        <span className={`pane-tag ${mode}`}>
          {mode === 'remote' ? '远程 SFTP' : '本地文件'}
        </span>

        {mode === 'local' && roots && roots.length > 1 && (
          <select
            className="drive-select"
            value={roots.find((r) => currentPath.toUpperCase().startsWith(r.toUpperCase())) || roots[0]}
            onChange={(e) => onNavigate(e.target.value)}
            title="切换本地盘符"
          >
            {roots.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        )}

        <button className="icon-btn" onClick={onGoUp} disabled={disabled} title="上级目录">
          <ArrowUp size={14} />
        </button>
        <button className="icon-btn" onClick={onGoHome} disabled={disabled} title="主目录">
          <Home size={14} />
        </button>

        <form className="path-form" onSubmit={handlePathSubmit}>
          <input
            className="path-input"
            value={pathDraft}
            disabled={disabled}
            onChange={(e) => setPathDraft(e.target.value)}
            placeholder={mode === 'remote' ? '/home/user' : 'C:\\Users'}
          />
        </form>

        <button className="icon-btn" onClick={onRefresh} disabled={disabled} title="刷新">
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
        </button>
        <button
          className="icon-btn"
          disabled={disabled}
          onClick={() => {
            setCreatingKind('dir')
            setCreatingName('')
          }}
          title="新建文件夹"
        >
          <FolderPlus size={14} />
        </button>
        {mode === 'remote' && onCreateFile && (
          <button
            className="icon-btn"
            disabled={disabled}
            onClick={() => {
              setCreatingKind('file')
              setCreatingName('')
            }}
            title="新建空文件"
          >
            <FilePlus size={14} />
          </button>
        )}
        {mode === 'remote' && onUploadFromDialog && (
          <button
            className="btn btn-primary"
            style={{ height: 26, padding: '0 9px', fontSize: 12 }}
            disabled={disabled}
            onClick={onUploadFromDialog}
            title="选择本地文件上传到此目录"
          >
            <Upload size={12} />
            上传
          </button>
        )}
        {mode === 'local' && onOpenExplorer && (
          <button
            className="icon-btn"
            onClick={() => onOpenExplorer(currentPath)}
            title="在系统资源管理器中打开"
          >
            <FolderOpen size={14} />
          </button>
        )}
      </div>

      <div className="file-filter-bar">
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          {loading ? '正在加载目录...' : `共 ${visibleEntries.length} 项`}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {creatingKind && (
            <form onSubmit={handleCreateSubmit} style={{ display: 'flex', gap: 4 }}>
              <input
                className="mini-filter"
                style={{ width: 150 }}
                autoFocus
                value={creatingName}
                onChange={(e) => setCreatingName(e.target.value)}
                placeholder={creatingKind === 'dir' ? '新文件夹名称' : '新文件名称'}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setCreatingKind(null)
                }}
              />
              <button
                type="submit"
                className="btn btn-primary"
                style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
              >
                确定
              </button>
            </form>
          )}
          <input
            className="mini-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="过滤当前目录..."
          />
        </div>
      </div>

      <div className="file-table-wrap">
        {error ? (
          <div className="file-pane-empty" style={{ color: '#f87171' }}>
            {error}
          </div>
        ) : disabled ? (
          <div className="file-pane-empty">等待 SSH 会话连接建立...</div>
        ) : visibleEntries.length === 0 && !loading ? (
          <div className="file-pane-empty">当前目录为空</div>
        ) : (
          <table className="file-table">
            <thead>
              <tr>
                <th>名称</th>
                <th style={{ width: 88 }}>大小</th>
                <th style={{ width: 92 }}>权限</th>
                <th style={{ width: 132 }}>修改时间</th>
                <th style={{ width: mode === 'remote' ? 136 : 92, textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((entry) => {
                const isSelected = selectedPath === entry.path
                const isRenaming = renamingEntry?.path === entry.path
                return (
                  <tr
                    key={entry.path}
                    className={isSelected ? 'selected' : ''}
                    onClick={() => setSelectedPath(entry.path)}
                    onDoubleClick={() => {
                      if (entry.type === 'd') {
                        onNavigate(entry.path)
                      } else if (mode === 'remote' && onEditRemote) {
                        onEditRemote(entry)
                      }
                    }}
                  >
                    <td>
                      <div className="file-name-cell">
                        {entry.type === 'd' ? (
                          <Folder size={14} color="var(--folder)" style={{ flexShrink: 0 }} />
                        ) : entry.type === 'l' ? (
                          <Link2 size={14} color="#22d3ee" style={{ flexShrink: 0 }} />
                        ) : (
                          <File size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                        )}
                        {isRenaming ? (
                          <input
                            className="mini-filter"
                            style={{ width: 180 }}
                            autoFocus
                            value={renameDraft}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={handleRenameSubmit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameSubmit()
                              if (e.key === 'Escape') setRenamingEntry(null)
                            }}
                          />
                        ) : (
                          <span className="file-name-text" title={entry.name}>
                            {entry.name}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="file-mono">
                      {entry.type === 'd' ? '—' : formatBytes(entry.size)}
                    </td>
                    <td className="file-mono">{entry.permissions}</td>
                    <td className="file-mono">{formatTime(entry.modifyTime)}</td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div className="file-row-actions">
                        <button
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          onClick={() => onTransfer(entry)}
                          title={mode === 'remote' ? '下载到本地' : '上传到远程当前目录'}
                        >
                          {mode === 'remote' ? <Download size={13} /> : <Upload size={13} />}
                        </button>
                        {mode === 'remote' && entry.type !== 'd' && onEditRemote && (
                          <button
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            onClick={() => onEditRemote(entry)}
                            title="在线编辑"
                          >
                            <FileCode2 size={13} />
                          </button>
                        )}
                        {mode === 'remote' && onChmodRemote && (
                          <button
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            onClick={() => onChmodRemote(entry)}
                            title="修改权限 (chmod)"
                          >
                            <Shield size={13} />
                          </button>
                        )}
                        <button
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          onClick={() => {
                            setRenamingEntry(entry)
                            setRenameDraft(entry.name)
                          }}
                          title="重命名"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          className="icon-btn danger"
                          style={{ width: 24, height: 24 }}
                          onClick={() => onDelete(entry)}
                          title="删除"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
