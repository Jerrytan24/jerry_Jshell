/**
 * GitHub Release Auto-Updater for JShell (Windows MSI & EXE).
 * Checks https://github.com/Jerrytan24/jerry_Jshell/releases, compares SemVer,
 * streams the latest .msi binary with progress & speed, and launches msiexec.
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { UpdateCheckResult, UpdateDownloadProgress } from '../../src/shared/types'

export const GITHUB_OWNER = 'Jerrytan24'
export const GITHUB_REPO = 'jerry_Jshell'
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`

function parseSemver(raw: string): [number, number, number, string] {
  const clean = String(raw || '')
    .trim()
    .replace(/^v/i, '')
  const [core, pre = ''] = clean.split('-', 2)
  const parts = core.split('.').map((n) => {
    const parsed = Number.parseInt(n, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0, pre]
}

/**
 * Returns >0 if `a > b`, <0 if `a < b`, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const [aMaj, aMin, aPat, aPre] = parseSemver(a)
  const [bMaj, bMin, bPat, bPre] = parseSemver(b)
  if (aMaj !== bMaj) return aMaj - bMaj
  if (aMin !== bMin) return aMin - bMin
  if (aPat !== bPat) return aPat - bPat
  if (!aPre && bPre) return 1
  if (aPre && !bPre) return -1
  return aPre.localeCompare(bPre)
}

interface GitHubAsset {
  name: string
  size: number
  browser_download_url: string
}

interface GitHubRelease {
  tag_name: string
  name?: string
  body?: string
  published_at?: string
  html_url?: string
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubAsset[]
}

function fetchJson<T>(url: string, userAgent: string, timeoutMs = 12000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        timeout: timeoutMs
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume()
          fetchJson<T>(res.headers.location, userAgent, timeoutMs).then(resolve, reject)
          return
        }

        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (!res.statusCode || res.statusCode >= 400) {
            const err = new Error(`GitHub API 请求失败 (HTTP ${res.statusCode})`)
            ;(err as Error & { statusCode?: number }).statusCode = res.statusCode
            reject(err)
            return
          }
          try {
            resolve(JSON.parse(text) as T)
          } catch (e) {
            reject(new Error(`解析 GitHub Release 响应失败: ${(e as Error).message}`))
          }
        })
      }
    )

    req.on('timeout', () => {
      req.destroy()
      reject(new Error('连接 GitHub Releases 超时'))
    })
    req.on('error', (err) => reject(err))
  })
}

export function selectBestWindowsAsset(assets: GitHubAsset[] = []): GitHubAsset | null {
  const msi = assets.find((a) => a.name.toLowerCase().endsWith('.msi'))
  if (msi) return msi
  const exe = assets.find((a) => a.name.toLowerCase().endsWith('.exe'))
  if (exe) return exe
  return assets[0] || null
}

export class GitHubReleaseUpdater {
  private currentVersion: string
  private activeRequest: http.ClientRequest | null = null
  private cancelled = false

  constructor(currentVersion: string) {
    this.currentVersion = currentVersion
  }

  async check(): Promise<UpdateCheckResult> {
    const ua = `JShell/${this.currentVersion}`
    let release: GitHubRelease | null = null

    try {
      release = await fetchJson<GitHubRelease>(
        `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
        ua
      )
    } catch (err) {
      const code = (err as Error & { statusCode?: number }).statusCode
      if (code === 404) {
        // Fallback: repository may have no published release yet or only prereleases
        try {
          const list = await fetchJson<GitHubRelease[]>(
            `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=1`,
            ua
          )
          release = list.find((r) => !r.draft) || null
        } catch {
          release = null
        }
      } else {
        throw err
      }
    }

    if (!release || !release.tag_name) {
      return {
        currentVersion: this.currentVersion,
        latestVersion: this.currentVersion,
        hasUpdate: false,
        releaseName: '暂无已发布的 GitHub Release',
        releaseNotes: '当前仓库尚未发布新版本，发布 Release 后 JShell 将自动同步检测。',
        htmlUrl: RELEASES_PAGE_URL
      }
    }

    const latestVersion = release.tag_name.replace(/^v/i, '')
    const hasUpdate = compareSemver(latestVersion, this.currentVersion) > 0
    const asset = selectBestWindowsAsset(release.assets)

    return {
      currentVersion: this.currentVersion,
      latestVersion,
      hasUpdate,
      releaseName: release.name || release.tag_name,
      releaseNotes: release.body || '',
      publishedAt: release.published_at,
      htmlUrl: release.html_url || RELEASES_PAGE_URL,
      assetName: asset?.name,
      assetSize: asset?.size,
      downloadUrl: asset?.browser_download_url
    }
  }

  cancelDownload(): void {
    this.cancelled = true
    if (this.activeRequest) {
      this.activeRequest.destroy()
      this.activeRequest = null
    }
  }

  async download(
    downloadUrl: string,
    fileName: string,
    targetDir: string,
    onProgress: (p: UpdateDownloadProgress) => void
  ): Promise<string> {
    this.cancelled = false
    await fsp.mkdir(targetDir, { recursive: true })
    const safeName = path.basename(fileName || 'JShell-Update.msi')
    const finalPath = path.join(targetDir, safeName)
    const partPath = `${finalPath}.part`

    const fetchStream = (url: string, redirectsLeft = 5): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        if (this.cancelled) return reject(new Error('已取消下载'))
        const client = url.startsWith('https:') ? https : http
        const req = client.get(
          url,
          {
            headers: {
              'User-Agent': `JShell/${this.currentVersion}`,
              Accept: 'application/octet-stream'
            }
          },
          (res) => {
            if (
              res.statusCode &&
              res.statusCode >= 300 &&
              res.statusCode < 400 &&
              res.headers.location &&
              redirectsLeft > 0
            ) {
              res.resume()
              fetchStream(res.headers.location, redirectsLeft - 1).then(resolve, reject)
              return
            }

            if (!res.statusCode || res.statusCode >= 400) {
              res.resume()
              reject(new Error(`下载安装包失败 (HTTP ${res.statusCode})`))
              return
            }

            const total = Number(res.headers['content-length'] || 0)
            let downloaded = 0
            let lastTime = Date.now()
            let lastBytes = 0

            const fileStream = fs.createWriteStream(partPath)

            const fail = (err: Error) => {
              fileStream.destroy()
              fsp.rm(partPath, { force: true }).catch(() => {})
              reject(err)
            }

            res.on('data', (chunk: Buffer) => {
              if (this.cancelled) {
                req.destroy()
                return
              }
              downloaded += chunk.length
              const now = Date.now()
              const dt = now - lastTime
              if (dt >= 150 || (total > 0 && downloaded >= total)) {
                const speed = dt > 0 ? Math.round(((downloaded - lastBytes) * 1000) / dt) : 0
                lastTime = now
                lastBytes = downloaded
                onProgress({
                  downloaded,
                  total,
                  percent: total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0,
                  speed
                })
              }
            })

            res.on('error', (err) => fail(err))
            fileStream.on('error', (err) => fail(err))
            fileStream.on('finish', () => {
              if (this.cancelled) {
                fsp.rm(partPath, { force: true }).catch(() => {})
                reject(new Error('已取消下载'))
                return
              }
              fsp
                .rename(partPath, finalPath)
                .then(() => {
                  onProgress({
                    downloaded,
                    total: total || downloaded,
                    percent: 100,
                    speed: 0
                  })
                  resolve(finalPath)
                })
                .catch(reject)
            })

            res.pipe(fileStream)
          }
        )

        this.activeRequest = req
        req.on('error', (err) => {
          if (this.cancelled) reject(new Error('已取消下载'))
          else reject(err)
        })
      })

    try {
      return await fetchStream(downloadUrl)
    } finally {
      this.activeRequest = null
    }
  }

  launchInstaller(installerPath: string): void {
    if (process.platform === 'win32' && installerPath.toLowerCase().endsWith('.msi')) {
      const child = spawn('msiexec.exe', ['/i', installerPath], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
      return
    }
    const child = spawn(installerPath, [], {
      detached: true,
      stdio: 'ignore'
    })
    child.unref()
  }
}
