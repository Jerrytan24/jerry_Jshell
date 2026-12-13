import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  X
} from 'lucide-react'
import type { UpdateCheckResult, UpdateDownloadProgress } from '@shared/types'
import { formatBytes, formatSpeed } from '../utils/format'

interface UpdateModalProps {
  initialInfo?: UpdateCheckResult | null
  onClose: () => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  initialInfo,
  onClose,
  onNotify
}) => {
  const [checking, setChecking] = useState(!initialInfo)
  const [info, setInfo] = useState<UpdateCheckResult | null>(initialInfo || null)
  const [error, setError] = useState<string | null>(null)

  const [downloading, setDownloading] = useState(false)
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null)
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null)

  const runCheck = async () => {
    setChecking(true)
    setError(null)
    try {
      const res = await window.jshell.updater.check()
      setInfo(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    if (!initialInfo) {
      void runCheck()
    }
    return window.jshell.updater.onProgress((p) => setProgress(p))
  }, [initialInfo])

  const handleDownload = async () => {
    if (!info?.downloadUrl) return
    setDownloading(true)
    setError(null)
    setProgress({ downloaded: 0, total: info.assetSize || 0, percent: 0, speed: 0 })
    const res = await window.jshell.updater.download(
      info.downloadUrl,
      info.assetName || `JShell-${info.latestVersion}.msi`
    )
    setDownloading(false)
    if (res.ok && res.filePath) {
      setDownloadedPath(res.filePath)
      onNotify('success', '新版 MSI 安装包已下载完成，可点击立即安装')
    } else if (res.error) {
      setError(res.error)
    }
  }

  const handleInstall = async () => {
    if (!downloadedPath) return
    await window.jshell.updater.install(downloadedPath)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog narrow" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Rocket size={16} color="var(--accent-hover)" />
            <span className="modal-title">检查 GitHub Release 更新</span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          {checking ? (
            <div className="file-pane-empty" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Loader2 size={16} className="spin" />
              <span>正在连接 GitHub 检测最新版本...</span>
            </div>
          ) : error ? (
            <div className="hop-card" style={{ borderColor: 'rgba(239, 68, 68, 0.4)' }}>
              <span style={{ color: '#f87171', fontSize: 12.5 }}>{error}</span>
            </div>
          ) : info ? (
            <>
              <div className="hop-card" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>当前本地版本</span>
                  <span className="file-mono" style={{ fontWeight: 600 }}>v{info.currentVersion}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>GitHub 最新版本</span>
                  <span
                    className="file-mono"
                    style={{
                      fontWeight: 700,
                      color: info.hasUpdate ? 'var(--accent-hover)' : 'var(--success)'
                    }}
                  >
                    v{info.latestVersion}
                  </span>
                </div>
                {info.assetName && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>同步安装包</span>
                    <span className="file-mono" style={{ fontSize: 11.5 }}>
                      {info.assetName}
                      {info.assetSize ? ` (${formatBytes(info.assetSize)})` : ''}
                    </span>
                  </div>
                )}
              </div>

              {info.hasUpdate ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent-hover)' }}>
                    发现新版本：{info.releaseName}
                  </div>
                  {info.releaseNotes && (
                    <pre className="ddl-pre" style={{ maxHeight: 160, fontSize: 12, color: 'var(--text-secondary)' }}>
                      {info.releaseNotes}
                    </pre>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--success)', fontSize: 13 }}>
                  <CheckCircle2 size={16} />
                  <span>当前已是最新版本</span>
                </div>
              )}

              {downloading && progress && (
                <div className="hop-card" style={{ gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>正在从 GitHub Release 同步下载...</span>
                    <span className="file-mono">
                      {progress.percent}% · {formatSpeed(progress.speed)}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${progress.percent}%` }} />
                  </div>
                  <div className="file-mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {formatBytes(progress.downloaded)} / {progress.total > 0 ? formatBytes(progress.total) : '—'}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="modal-footer">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-secondary"
              disabled={checking || downloading}
              onClick={runCheck}
            >
              <RefreshCw size={12} className={checking ? 'spin' : ''} />
              重新检测
            </button>
            {info?.htmlUrl && (
              <button
                className="btn btn-ghost"
                onClick={() => void window.jshell.updater.openReleasePage(info.htmlUrl)}
              >
                <ExternalLink size={12} />
                GitHub
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {downloading ? (
              <button
                className="btn btn-danger"
                onClick={() => void window.jshell.updater.cancelDownload()}
              >
                取消下载
              </button>
            ) : downloadedPath ? (
              <button className="btn btn-primary" onClick={handleInstall}>
                <Rocket size={13} />
                立即安装并重启
              </button>
            ) : info?.hasUpdate && info.downloadUrl ? (
              <button className="btn btn-primary" onClick={handleDownload}>
                <Download size={13} />
                下载并更新
              </button>
            ) : (
              <button className="btn btn-ghost" onClick={onClose}>
                关闭
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
