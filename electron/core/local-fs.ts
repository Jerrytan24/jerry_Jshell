import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { FileEntry } from '../../src/shared/types'

function formatMode(mode: number, isDir: boolean): string {
  const prefix = isDir ? 'd' : '-'
  const perms = [
    mode & 0o400 ? 'r' : '-',
    mode & 0o200 ? 'w' : '-',
    mode & 0o100 ? 'x' : '-',
    mode & 0o040 ? 'r' : '-',
    mode & 0o020 ? 'w' : '-',
    mode & 0o010 ? 'x' : '-',
    mode & 0o004 ? 'r' : '-',
    mode & 0o002 ? 'w' : '-',
    mode & 0o001 ? 'x' : '-'
  ]
  return prefix + perms.join('')
}

export function getLocalHomeDir(): string {
  return os.homedir()
}

export async function listLocalRoots(): Promise<string[]> {
  if (process.platform !== 'win32') {
    return ['/']
  }
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
  const roots: string[] = []
  await Promise.all(
    letters.map(async (letter) => {
      const root = `${letter}:\\`
      try {
        await fs.access(root)
        roots.push(root)
      } catch {
        // drive not mounted
      }
    })
  )
  return roots.sort()
}

export async function listLocalDir(localPath: string): Promise<FileEntry[]> {
  const normalized = path.resolve(localPath || os.homedir())
  const dirents = await fs.readdir(normalized, { withFileTypes: true })
  const results: FileEntry[] = []

  await Promise.all(
    dirents.map(async (dirent) => {
      const fullPath = path.join(normalized, dirent.name)
      try {
        const st = await fs.lstat(fullPath)
        let type: 'd' | '-' | 'l' = dirent.isDirectory()
          ? 'd'
          : dirent.isSymbolicLink()
            ? 'l'
            : '-'

        if (type === 'l') {
          try {
            const targetStat = await fs.stat(fullPath)
            if (targetStat.isDirectory()) type = 'd'
          } catch {
            // broken symlink
          }
        }

        results.push({
          name: dirent.name,
          path: fullPath,
          type,
          size: type === 'd' ? 0 : st.size,
          modifyTime: st.mtimeMs,
          mode: st.mode,
          permissions: formatMode(st.mode, type === 'd'),
          isHidden: dirent.name.startsWith('.')
        })
      } catch {
        // Skip locked Windows system files (e.g. pagefile.sys / System Volume Information)
      }
    })
  )

  return results.sort((a, b) => {
    if (a.type === 'd' && b.type !== 'd') return -1
    if (a.type !== 'd' && b.type === 'd') return 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })
}

export async function mkdirLocal(localPath: string): Promise<void> {
  await fs.mkdir(localPath, { recursive: true })
}

export async function renameLocal(oldPath: string, newPath: string): Promise<void> {
  await fs.rename(oldPath, newPath)
}

export async function removeLocal(localPath: string): Promise<void> {
  await fs.rm(localPath, { recursive: true, force: true })
}
