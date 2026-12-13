export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '—'
  return `${formatBytes(bytesPerSec)}/s`
}

export function formatTime(ms?: number): string {
  if (!ms) return '—'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function joinPosixPath(dir: string, name: string): string {
  if (!dir || dir === '/') return `/${name.replace(/^\/+/, '')}`
  return `${dir.replace(/\/+$/, '')}/${name.replace(/^\/+/, '')}`
}

export function parentPosixPath(dir: string): string {
  if (!dir || dir === '/') return '/'
  const cleaned = dir.replace(/\/+$/, '')
  const idx = cleaned.lastIndexOf('/')
  if (idx <= 0) return '/'
  return cleaned.slice(0, idx)
}

export function joinLocalPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/'
  const cleanDir = dir.endsWith(sep) ? dir : dir + sep
  return cleanDir + name
}

export function parentLocalPath(dir: string): string {
  if (!dir) return ''
  // Windows drive root like C:\
  if (/^[a-zA-Z]:\\?$/.test(dir)) {
    return dir.length === 2 ? `${dir}\\` : dir
  }
  const sep = dir.includes('\\') ? '\\' : '/'
  const cleaned = dir.replace(/[\\/]+$/, '')
  const idx = cleaned.lastIndexOf(sep)
  if (idx < 0) return dir
  if (sep === '\\' && idx === 2 && cleaned[1] === ':') {
    return `${cleaned.slice(0, 2)}\\`
  }
  return idx === 0 ? sep : cleaned.slice(0, idx)
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}
