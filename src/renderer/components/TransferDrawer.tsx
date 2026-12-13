import React from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Pause,
  Play,
  Trash2,
  X
} from 'lucide-react'
import type { TransferItem } from '@shared/types'
import { formatBytes, formatSpeed } from '../utils/format'

interface TransferDrawerProps {
  items: TransferItem[]
  onPause: (id: string) => void
  onResume: (id: string) => void
  onCancel: (id: string) => void
  onClearFinished: () => void
  onClose: () => void
}

const STATUS_LABELS: Record<TransferItem['status'], string> = {
  queued: '等待中',
  running: '传输中',
  paused: '已暂停',
  completed: '已完成',
  error: '失败',
  cancelled: '已取消'
}

export const TransferDrawer: React.FC<TransferDrawerProps> = ({
  items,
  onPause,
  onResume,
  onCancel,
  onClearFinished,
  onClose
}) => {
  return (
    <section className="transfer-drawer">
      <div className="transfer-header">
        <span>传输队列 ({items.length})</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="btn btn-ghost"
            style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
            onClick={onClearFinished}
          >
            <Trash2 size={12} />
            清除已完成
          </button>
          <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={onClose}>
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="transfer-list">
        {items.length === 0 ? (
          <div className="file-pane-empty" style={{ padding: '26px 0' }}>
            暂无文件传输任务
          </div>
        ) : (
          items.map((item) => {
            const percent =
              item.status === 'completed'
                ? 100
                : item.total > 0
                  ? Math.min(100, Math.round((item.transferred / item.total) * 100))
                  : 0
            return (
              <div key={item.id} className="transfer-row">
                <div style={{ display: 'flex', justifyContent: 'center' }}>
                  {item.direction === 'upload' ? (
                    <ArrowUpRight size={15} color="var(--accent-hover)" />
                  ) : (
                    <ArrowDownLeft size={15} color="var(--success)" />
                  )}
                </div>

                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                    title={`${item.localPath} -> ${item.remotePath}`}
                  >
                    {item.fileName}
                    {item.isDirectory ? ' (文件夹)' : ''}
                  </div>
                  <div
                    className="file-mono"
                    style={{
                      fontSize: 11,
                      color: item.error ? '#f87171' : 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {item.error || (item.direction === 'upload' ? item.remotePath : item.localPath)}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${item.status}`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <div
                    className="file-mono"
                    style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between' }}
                  >
                    <span>
                      {formatBytes(item.transferred)} / {item.total > 0 ? formatBytes(item.total) : '—'}
                    </span>
                    <span>{percent}%</span>
                  </div>
                </div>

                <div className="file-mono" style={{ textAlign: 'right' }}>
                  {item.status === 'running' ? formatSpeed(item.speed) : STATUS_LABELS[item.status]}
                </div>

                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', textAlign: 'center' }}>
                  {item.direction === 'upload' ? '上传' : '下载'}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 3 }}>
                  {item.status === 'running' && (
                    <button
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      onClick={() => onPause(item.id)}
                      title="暂停"
                    >
                      <Pause size={12} />
                    </button>
                  )}
                  {item.status === 'paused' && (
                    <button
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      onClick={() => onResume(item.id)}
                      title="继续"
                    >
                      <Play size={12} />
                    </button>
                  )}
                  {(item.status === 'running' || item.status === 'paused') && (
                    <button
                      className="icon-btn danger"
                      style={{ width: 24, height: 24 }}
                      onClick={() => onCancel(item.id)}
                      title="取消"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
