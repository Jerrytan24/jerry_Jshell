import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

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
    '@justybase/db2',
    'serialport',
    '@serialport/bindings-cpp'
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

console.log('[jshell] Electron main & preload built successfully.')
