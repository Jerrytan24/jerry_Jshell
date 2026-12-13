import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

async function compileElectron() {
  const common = {
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: true,
    external: [
      'electron',
      '@electerm/ssh2',
      'diffie-hellman',
      'iconv-lite',
      'socks',
      'original-fs',
      'mysql2',
      'pg',
      'pg-native',
      'oracledb',
      'ioredis',
      'dmdb',
      'mssql',
      'tedious',
      '@justybase/db2'
    ]
  }
  await Promise.all([
    build({
      ...common,
      entryPoints: [path.join(root, 'electron/main.ts')],
      outfile: path.join(root, 'dist-electron/main.js')
    }),
    build({
      ...common,
      entryPoints: [path.join(root, 'electron/preload.ts')],
      outfile: path.join(root, 'dist-electron/preload.js')
    })
  ])
}

const server = await createServer({
  configFile: path.join(root, 'vite.config.ts')
})
await server.listen()
const address = server.resolvedUrls?.local?.[0] || 'http://localhost:5173'
console.log(`[jshell] Vite dev server running at ${address}`)

await compileElectron()

const electronBin = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron'
)

const launchEnv = {
  ...process.env,
  VITE_DEV_SERVER_URL: address
}
delete launchEnv.ELECTRON_RUN_AS_NODE

const child = spawn(electronBin, ['.'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: launchEnv
})

child.on('close', (code) => {
  server.close()
  process.exit(code ?? 0)
})
