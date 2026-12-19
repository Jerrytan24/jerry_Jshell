import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '..')

let core
let tmpDir
let testBundleFile

test.before(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jshell-test-'))
  const entry = path.join(tmpDir, 'core-entry.ts')
  testBundleFile = path.join(root, 'dist-electron', '.test-core-bundle.cjs')

  await fs.writeFile(
    entry,
    `
export * from ${JSON.stringify(path.join(root, 'electron/core/ssh-algorithms.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/fast-socket.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/terminal-pipeline.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/workspace-store.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/ssh-session.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/telnet-session.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/rlogin-session.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/serial-session.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/modem-transfer.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/sftp-service.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/transfer-manager.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/local-fs.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/db/sql-helpers.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/db/db-manager.ts'))}
export * from ${JSON.stringify(path.join(root, 'electron/core/updater.ts'))}
`,
    'utf8'
  )

  await build({
    entryPoints: [entry],
    outfile: testBundleFile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['@electerm/ssh2', 'diffie-hellman', 'iconv-lite', 'socks', 'mysql2', 'pg', 'pg-native', 'oracledb', 'ioredis', 'dmdb', 'mssql', 'tedious', '@justybase/db2', 'serialport', '@serialport/bindings-cpp']
  })

  core = require(testBundleFile)
})

test.after(async () => {
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
  if (testBundleFile) {
    await fs.rm(testBundleFile, { force: true })
  }
})

test('ssh-algorithms provides modern defaults and legacy fallback detection', () => {
  const def = core.getDefaultAlgorithms()
  const leg = core.getLegacyAlgorithms()
  assert.ok(def.kex.length > 0)
  assert.ok(leg.cipher.length > 0)
  assert.ok(leg.serverHostKey.includes('ssh-rsa'))
  assert.equal(core.canRetryWithLegacyAlgorithms(new Error('Handshake failed: no matching C->S cipher')), true)
  assert.equal(core.canRetryWithLegacyAlgorithms(new Error('All configured authentication methods failed')), false)
})

test('WorkspaceStore encrypts secrets on disk and strips secrets on export', async () => {
  const storeDir = path.join(tmpDir, 'store')
  const cryptoAdapter = {
    isAvailable: () => true,
    encrypt: (plain) => Buffer.from(`secret:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher) => Buffer.from(cipher, 'base64').toString('utf8').replace(/^secret:/, '')
  }
  const store = new core.WorkspaceStore(storeDir, cryptoAdapter)
  const sample = {
    groups: [{ id: 'g1', name: 'Prod', parentId: null, order: 0 }],
    sessions: [
      {
        id: 's1',
        name: 'App Server',
        groupId: 'g1',
        host: '10.0.0.10',
        port: 22,
        username: 'ubuntu',
        authType: 'password',
        password: 'MySuperSecretPassword!',
        createdAt: 1,
        updatedAt: 1
      }
    ],
    dbConnections: [
      {
        id: 'db1',
        name: 'Prod MySQL',
        groupId: 'g1',
        engine: 'mysql',
        host: '10.0.0.20',
        port: 3306,
        username: 'admin',
        password: 'DbSecretPassword!',
        sshTunnel: {
          enabled: true,
          host: '10.0.0.1',
          port: 22,
          username: 'root',
          password: 'TunnelSecretPassword!'
        },
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'db2',
        name: '国产达梦 DM8',
        groupId: 'g1',
        engine: 'dameng',
        host: '10.0.0.21',
        port: 5236,
        username: 'SYSDBA',
        password: 'DmSecretPassword!',
        createdAt: 1,
        updatedAt: 1
      },
      {
        id: 'db3',
        name: '人大金仓 KES',
        groupId: 'g1',
        engine: 'kingbase',
        host: '10.0.0.22',
        port: 54321,
        username: 'SYSTEM',
        database: 'TEST',
        password: 'KesSecretPassword!',
        createdAt: 1,
        updatedAt: 1
      }
    ],
    settings: core.DEFAULT_SETTINGS
  }

  await store.save(sample)
  const rawDisk = await fs.readFile(path.join(storeDir, 'jshell-workspace.json'), 'utf8')
  assert.ok(!rawDisk.includes('MySuperSecretPassword!'), 'Plaintext SSH password must not appear on disk')
  assert.ok(!rawDisk.includes('DbSecretPassword!'), 'Plaintext DB password must not appear on disk')
  assert.ok(!rawDisk.includes('DmSecretPassword!'), 'Plaintext Dameng password must not appear on disk')
  assert.ok(!rawDisk.includes('KesSecretPassword!'), 'Plaintext Kingbase password must not appear on disk')
  assert.ok(!rawDisk.includes('TunnelSecretPassword!'), 'Plaintext tunnel password must not appear on disk')
  assert.ok(rawDisk.includes('enc:v1:'))

  const loaded = await store.load()
  assert.equal(loaded.sessions[0].password, 'MySuperSecretPassword!')
  assert.equal(loaded.dbConnections[0].password, 'DbSecretPassword!')
  assert.equal(loaded.dbConnections[1].password, 'DmSecretPassword!')
  assert.equal(loaded.dbConnections[2].password, 'KesSecretPassword!')
  assert.equal(loaded.dbConnections[0].sshTunnel.password, 'TunnelSecretPassword!')

  const exported = JSON.parse(store.serializeForExport(loaded))
  assert.equal(exported.sessions[0].password, '')
  assert.equal(exported.dbConnections[0].password, '')
  assert.equal(exported.dbConnections[1].password, '')
  assert.equal(exported.dbConnections[2].password, '')
  assert.equal(exported.dbConnections[0].sshTunnel.password, '')
})

test('SQL helpers safely quote identifiers, serialize values, and tokenize Redis commands', () => {
  assert.equal(core.quoteMysqlId('my`table'), '`my``table`')
  assert.equal(core.quotePgId('my"table'), '"my""table"')
  assert.equal(core.quoteOracleId('USERS'), '"USERS"')
  assert.equal(core.quoteMssqlId('my]table'), '[my]]table]')
  assert.deepEqual(core.splitSchemaTable('analytics.events'), { schema: 'analytics', table: 'events' })
  assert.deepEqual(core.splitSchemaTable('users'), { schema: 'public', table: 'users' })
  assert.deepEqual(core.tokenizeCommandLine('SET "my key" \'hello world\' EX 60'), [
    'SET',
    'my key',
    'hello world',
    'EX',
    '60'
  ])
  const row = core.serializeRow({ big: 9007199254740993n, bin: Buffer.from([0xab, 0xcd]), nil: null })
  assert.equal(row.big, '9007199254740993')
  assert.equal(row.bin, '0xabcd')
  assert.equal(row.nil, null)
})

test('GitHubReleaseUpdater compares SemVer and prefers Windows MSI assets', () => {
  assert.ok(core.compareSemver('0.2.0', '0.1.0') > 0)
  assert.ok(core.compareSemver('v1.0.0', '0.9.9') > 0)
  assert.equal(core.compareSemver('v0.1.0', '0.1.0'), 0)
  assert.ok(core.compareSemver('0.1.0-beta.1', '0.1.0') < 0)

  const picked = core.selectBestWindowsAsset([
    { name: 'JShell-0.2.0-mac.dmg', size: 100, browser_download_url: 'https://example.com/mac.dmg' },
    { name: 'JShell-0.2.0-win-x64.exe', size: 200, browser_download_url: 'https://example.com/win.exe' },
    { name: 'JShell-0.2.0-win-x64.msi', size: 300, browser_download_url: 'https://example.com/win.msi' }
  ])
  assert.equal(picked?.name, 'JShell-0.2.0-win-x64.msi')
})

test('SshSession, SftpService, and TransferManager work end-to-end over real SSH2/SFTP server', async () => {
  const { Server, utils } = require('@electerm/ssh2')
  const { privateKey: hostKeyPem } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  })

  // In-memory virtual SFTP filesystem backed by real temp dir
  const remoteRoot = path.join(tmpDir, 'remote-root')
  await fs.mkdir(remoteRoot, { recursive: true })
  await fs.writeFile(path.join(remoteRoot, 'hello.txt'), 'hello from jshell sftp', 'utf8')

  const resolveVirtual = (p) => {
    const clean = (p || '/').replace(/^\/+/, '').replace(/\.\./g, '')
    return path.join(remoteRoot, clean)
  }

  let receivedPtyModes = null
  const server = new Server({ hostKeys: [hostKeyPem] }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === 'tester' && ctx.password === 'pass123') {
        ctx.accept()
      } else {
        ctx.reject(['password'])
      }
    })

    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (acceptPty, _rej, info) => {
          receivedPtyModes = info?.modes || null
          acceptPty()
        })
        session.on('env', (acceptEnv) => acceptEnv && acceptEnv())
        session.on('shell', (acceptShell) => {
          const stream = acceptShell()
          stream.write('Welcome to JShell Test SSH\r\n')
          stream.write('\x1b]7;file://localhost/var/log\x07')
          stream.on('data', (chunk) => {
            const s = chunk.toString()
            if (s === '\t') stream.write('AUTOCOMPLETE_OK/')
            else stream.write(`ECHO:${s}`)
          })
        })

        session.on('sftp', (acceptSftp) => {
          const sftpStream = acceptSftp()
          const handles = new Map()
          let nextId = 1

          sftpStream.on('REALPATH', (reqid, reqPath) => {
            sftpStream.name(reqid, [{ filename: reqPath === '.' ? '/' : reqPath, longname: '/', attrs: {} }])
          })

          sftpStream.on('OPENDIR', (reqid, dirPath) => {
            const handle = Buffer.from(`dir-${nextId++}`)
            handles.set(handle.toString(), { type: 'dir', path: resolveVirtual(dirPath), read: false })
            sftpStream.handle(reqid, handle)
          })

          sftpStream.on('READDIR', async (reqid, handle) => {
            const state = handles.get(handle.toString())
            if (!state || state.read) {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.EOF)
              return
            }
            state.read = true
            let ssh = null
  try {
              const items = await fs.readdir(state.path, { withFileTypes: true })
              const names = await Promise.all(
                items.map(async (d) => {
                  const st = await fs.stat(path.join(state.path, d.name))
                  return {
                    filename: d.name,
                    longname: `${d.isDirectory() ? 'drwxr-xr-x' : '-rw-r--r--'} 1 0 0 ${st.size} Jan 1 00:00 ${d.name}`,
                    attrs: {
                      mode: d.isDirectory() ? 0o040755 : 0o100644,
                      uid: 0,
                      gid: 0,
                      size: st.size,
                      atime: Math.floor(st.atimeMs / 1000),
                      mtime: Math.floor(st.mtimeMs / 1000)
                    }
                  }
                })
              )
              sftpStream.name(reqid, names)
            } catch {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.FAILURE)
            }
          })

          sftpStream.on('STAT', async (reqid, reqPath) => {
            let ssh = null
  try {
              const st = await fs.stat(resolveVirtual(reqPath))
              sftpStream.attrs(reqid, {
                mode: st.isDirectory() ? 0o040755 : 0o100644,
                uid: 0,
                gid: 0,
                size: st.size,
                atime: Math.floor(st.atimeMs / 1000),
                mtime: Math.floor(st.mtimeMs / 1000)
              })
            } catch {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.NO_SUCH_FILE)
            }
          })

          sftpStream.on('FSTAT', async (reqid, handle) => {
            const state = handles.get(handle.toString())
            if (!state?.fh) return sftpStream.status(reqid, utils.sftp.STATUS_CODE.FAILURE)
            const st = await state.fh.stat()
            sftpStream.attrs(reqid, {
              mode: 0o100644,
              uid: 0,
              gid: 0,
              size: st.size,
              atime: Math.floor(st.atimeMs / 1000),
              mtime: Math.floor(st.mtimeMs / 1000)
            })
          })

          sftpStream.on('OPEN', async (reqid, filename, flags) => {
            let ssh = null
  try {
              const isWrite = Boolean(flags & utils.sftp.OPEN_MODE.WRITE)
              const fh = await fs.open(resolveVirtual(filename), isWrite ? 'w+' : 'r')
              const handle = Buffer.from(`f-${nextId++}`)
              handles.set(handle.toString(), { type: 'file', fh })
              sftpStream.handle(reqid, handle)
            } catch {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.NO_SUCH_FILE)
            }
          })

          sftpStream.on('READ', async (reqid, handle, offset, length) => {
            const state = handles.get(handle.toString())
            if (!state?.fh) return sftpStream.status(reqid, utils.sftp.STATUS_CODE.FAILURE)
            const buf = Buffer.allocUnsafe(length)
            const { bytesRead } = await state.fh.read(buf, 0, length, offset)
            if (bytesRead === 0) {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.EOF)
            } else {
              sftpStream.data(reqid, buf.subarray(0, bytesRead))
            }
          })

          sftpStream.on('WRITE', async (reqid, handle, offset, data) => {
            const state = handles.get(handle.toString())
            if (!state?.fh) return sftpStream.status(reqid, utils.sftp.STATUS_CODE.FAILURE)
            await state.fh.write(data, 0, data.length, offset)
            sftpStream.status(reqid, utils.sftp.STATUS_CODE.OK)
          })

          sftpStream.on('MKDIR', async (reqid, reqPath) => {
            let ssh = null
  try {
              await fs.mkdir(resolveVirtual(reqPath), { recursive: true })
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.OK)
            } catch {
              sftpStream.status(reqid, utils.sftp.STATUS_CODE.FAILURE)
            }
          })

          sftpStream.on('CLOSE', async (reqid, handle) => {
            const key = handle.toString()
            const state = handles.get(key)
            if (state?.fh) await state.fh.close()
            handles.delete(key)
            sftpStream.status(reqid, utils.sftp.STATUS_CODE.OK)
          })
        })
      })
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const sessionConfig = {
    id: 'test-1',
    name: 'Local Test',
    groupId: null,
    host: '127.0.0.1',
    port,
    username: 'tester',
    authType: 'password',
    password: 'pass123',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }

  let ssh = null
  try {
    // 1. Test connection latency check
    const probe = await core.testSshConnection(sessionConfig)
    assert.equal(probe.ok, true)
    assert.equal(typeof probe.latencyMs, 'number')

    // 2. Connect real SSH session & verify shell I/O + OSC7 CWD
    let output = ''
    let detectedCwd = ''
    ssh = new core.SshSession('tab-1', sessionConfig, {
      onData: (chunk) => {
        output += chunk
      },
      onStatus: () => {},
      onCwd: (cwd) => {
        detectedCwd = cwd
      }
    })
    await ssh.connect(80, 24)
    assert.ok(receivedPtyModes !== null, 'PTY must be allocated')
    ssh.write('ping-jshell')
    ssh.write('\t')
    await new Promise((r) => setTimeout(r, 80))
    assert.ok(output.includes('Welcome to JShell Test SSH'))
    assert.ok(output.includes('ECHO:ping-jshell'))
    assert.ok(output.includes('AUTOCOMPLETE_OK/'), 'Tab (0x09) must reach remote shell')
    assert.equal(detectedCwd, '/var/log')

    // 2b. Measure real interactive single-keystroke echo round-trip latency (20 trials)
    const latencies = []
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 6)) // idle spacing like human fast typing
      const marker = `K${i}`
      const t0 = performance.now()
      ssh.write(marker)
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('Echo timeout')), 1000)
        const check = () => {
          if (output.includes(`ECHO:${marker}`)) {
            clearTimeout(deadline)
            resolve()
          } else {
            setImmediate(check)
          }
        }
        check()
      })
      latencies.push(performance.now() - t0)
      ssh.ackOutput(marker.length + 5)
    }
    latencies.sort((a, b) => a - b)
    const p50 = latencies[Math.floor(latencies.length * 0.5)]
    const p95 = latencies[Math.floor(latencies.length * 0.95)]
    console.log(`[benchmark] SSH keystroke echo RTT: p50=${p50.toFixed(2)}ms, p95=${p95.toFixed(2)}ms`)
    assert.ok(p50 < 5, `Expected sub-5ms p50 local echo RTT, got ${p50.toFixed(2)}ms`)
    assert.ok(p95 < 15, `Expected <15ms p95 local echo RTT, got ${p95.toFixed(2)}ms`)

    // 3. Test SFTP list, readFile, writeFile
    const sftp = new core.SftpService()
    const entries = await sftp.list('tab-1', ssh.getConnection(), '/')
    assert.ok(entries.some((e) => e.name === 'hello.txt'))

    const readRes = await sftp.readFile('tab-1', ssh.getConnection(), '/hello.txt')
    assert.equal(readRes.content, 'hello from jshell sftp')

    await sftp.writeFile('tab-1', ssh.getConnection(), '/edited.txt', 'updated via jshell')
    const verifyEdited = await sftp.readFile('tab-1', ssh.getConnection(), '/edited.txt')
    assert.equal(verifyEdited.content, 'updated via jshell')

    // 4. Test TransferManager concurrent fastXfer upload + download with 256KB binary checksum
    const payload = crypto.randomBytes(256 * 1024)
    const srcLocal = path.join(tmpDir, 'upload.bin')
    const dstLocal = path.join(tmpDir, 'download.bin')
    await fs.writeFile(srcLocal, payload)

    const events = []
    const tx = new core.TransferManager((item) => events.push(item))

    const waitDone = (id) =>
      new Promise((resolve, reject) => {
        const timer = setInterval(() => {
          const found = events.findLast((e) => e.id === id)
          if (found?.status === 'completed') {
            clearInterval(timer)
            resolve(found)
          } else if (found?.status === 'error') {
            clearInterval(timer)
            reject(new Error(found.error))
          }
        }, 25)
      })

    const up = await tx.start(ssh.getConnection(), {
      tabId: 'tab-1',
      direction: 'upload',
      localPath: srcLocal,
      remotePath: '/uploaded.bin',
      isDirectory: false
    })
    await waitDone(up.id)

    const down = await tx.start(ssh.getConnection(), {
      tabId: 'tab-1',
      direction: 'download',
      localPath: dstLocal,
      remotePath: '/uploaded.bin',
      isDirectory: false
    })
    await waitDone(down.id)

    const downloadedBuf = await fs.readFile(dstLocal)
    assert.equal(
      crypto.createHash('sha256').update(downloadedBuf).digest('hex'),
      crypto.createHash('sha256').update(payload).digest('hex')
    )

    sftp.close('tab-1')
  } finally {
    ssh?.disconnect()
    server.close()
  }
})

test('msi-project-created hook patches WiX UI to always show InstallDirDlg for custom path', async () => {
  const { patchMsiWxsContent } = await import('../scripts/msi-project-created.cjs')
  const tplPath = path.resolve(
    process.cwd(),
    'node_modules/app-builder-lib/templates/msi/template.xml'
  )
  const rawTemplate = await fs.readFile(tplPath, 'utf8')
  const patched = patchMsiWxsContent(rawTemplate)

  assert.ok(
    patched.includes(
      '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="InstallDirDlg" Order="8">1</Publish>'
    )
  )
  assert.ok(
    !patched.includes(
      '<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="6">WixAppFolder = "WixPerUserFolder"</Publish>'
    )
  )
  assert.ok(
    !patched.includes(
      '<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value="InstallScopeDlg" Order="2">NOT Installed</Publish>'
    )
  )
})

test('network/security device profiles use one-shot legacy SSH algorithms and keyword highlighting', () => {
  const ciscoCfg = {
    id: 'c1',
    name: 'Cisco-Core',
    groupId: null,
    protocol: 'ssh',
    deviceProfile: 'cisco-ios',
    host: '10.0.0.1',
    port: 22,
    username: 'admin',
    authType: 'password',
    appearance: { highlightPreset: 'network-security' },
    createdAt: 0,
    updatedAt: 0
  }
  assert.equal(core.shouldStartWithLegacy(ciscoCfg), true)
  const alg = core.resolveAlgorithmsForSession(ciscoCfg)
  assert.ok(alg.kex.includes('diffie-hellman-group1-sha1'))
  assert.ok(alg.cipher.includes('aes128-cbc'))
  assert.ok(alg.serverHostKey.includes('ssh-rsa'))

  const rules = core.compileHighlightRules(ciscoCfg)
  const highlighted = core.applyKeywordHighlights(
    'Interface GigabitEthernet0/0/1 is UP, peer 10.20.1.1 DENIED packet',
    rules
  )
  assert.ok(highlighted.includes('\x1b[1;32mUP\x1b[0m'))
  assert.ok(highlighted.includes('\x1b[1;31mDENIED\x1b[0m'))
  assert.ok(highlighted.includes('\x1b[36mGigabitEthernet0/0/1\x1b[0m'))
  assert.ok(highlighted.includes('\x1b[36m10.20.1.1\x1b[0m'))
})

test('TelnetSession connects in <100ms, handles RFC 854 IAC/NAWS/TTYPE, login scripts, and logging', async () => {
  const receivedFromClient = []
  let sawNaws = false
  let sawTtype = false

  const server = net.createServer((sock) => {
    sock.setNoDelay(true)
    // Ask client for NAWS, TTYPE, and announce remote ECHO
    sock.write(Buffer.from([255, 253, 31, 255, 253, 24, 255, 251, 1]))
    // Request TTYPE SEND
    sock.write(Buffer.from([255, 250, 24, 1, 255, 240]))
    sock.write('Huawei VRP\r\nUsername:')

    let stage = 'user'
    sock.on('data', (chunk) => {
      if (chunk.includes(Buffer.from([255, 250, 31]))) sawNaws = true
      if (chunk.includes(Buffer.from('vt100', 'ascii'))) sawTtype = true
      const text = chunk.toString('utf8').replace(/\xff[\xfa-\xfe].?/g, '')
      if (!text) return
      receivedFromClient.push(text)
      if (stage === 'user' && text.includes('netadmin')) {
        stage = 'pass'
        sock.write('\r\nPassword:')
      } else if (stage === 'pass' && text.includes('SecretPass')) {
        stage = 'cli'
        sock.write('\r\n<Core-Switch>')
      } else if (stage === 'cli' && text.includes('screen-length 0 temporary')) {
        stage = 'done'
        sock.write('\r\nInfo: The configuration takes effect.\r\nInterface GigabitEthernet0/0/1 UP\r\n<Core-Switch>')
      }
    })
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const logDir = path.join(tmpDir, 'telnet-logs')
  let output = ''

  const session = new core.TelnetSession(
    'tel-1',
    {
      id: 'tel-cfg',
      name: 'Huawei-Telnet',
      groupId: null,
      protocol: 'telnet',
      host: '127.0.0.1',
      port,
      username: 'netadmin',
      password: 'SecretPass',
      authType: 'password',
      terminal: { termType: 'vt100' },
      appearance: { highlightPreset: 'network-security' },
      loginPrompts: { enabled: true },
      loginScripts: [
        { id: 's1', expect: '<[^>]+>\\s*$', send: 'screen-length 0 temporary', isRegex: true, delayMs: 10, enabled: true }
      ],
      logging: { enabled: true, autoStart: true, directory: logDir, timestamp: true, stripAnsi: true },
      createdAt: 0,
      updatedAt: 0
    },
    {
      onData: (d) => { output += d },
      onStatus: () => {}
    }
  )

  try {
    const res = await session.connect(120, 40)
    console.log(`[benchmark] Telnet connect latency: ${res.latencyMs}ms (TCP ${res.tcpLatencyMs}ms)`)
    assert.ok(res.latencyMs < 100, `Expected Telnet connect <100ms, got ${res.latencyMs}ms`)
    assert.ok(res.logFilePath)

    // Wait for auto-login + expect/send script to finish
    for (let i = 0; i < 40; i++) {
      if (output.includes('The configuration takes effect')) break
      await new Promise((r) => setTimeout(r, 25))
    }

    assert.ok(sawNaws, 'Expected Telnet NAWS subnegotiation')
    assert.ok(sawTtype, 'Expected Telnet TTYPE vt100 reply')
    assert.ok(output.includes('The configuration takes effect'))
    assert.ok(output.includes('\x1b[1;32mUP\x1b[0m'), 'Expected network keyword highlighting')

    session.disconnect()
    await new Promise((r) => setTimeout(r, 50))
    const logContent = await fs.readFile(res.logFilePath, 'utf8')
    assert.ok(logContent.includes('The configuration takes effect'))
    assert.ok(!logContent.includes('\x1b['), 'Expected ANSI codes stripped from session log')
  } finally {
    session.disconnect()
    server.close()
  }
})

test('RloginSession completes RFC 1282 handshake and connects in <100ms', async () => {
  let receivedHandshake = ''
  const server = net.createServer((sock) => {
    sock.setNoDelay(true)
    let handshaked = false
    sock.on('data', (chunk) => {
      if (!handshaked) {
        receivedHandshake += chunk.toString('utf8')
        if (receivedHandshake.split('\0').length >= 5) {
          handshaked = true
          sock.write(Buffer.concat([Buffer.from([0x00]), Buffer.from('Rlogin Ready\r\n')]))
        }
        return
      }
      let data = chunk
      if (data.length >= 12 && data[0] === 0xff && data[1] === 0xff && data[2] === 0x73 && data[3] === 0x73) {
        data = data.subarray(12)
      }
      if (data.length > 0) {
        sock.write(Buffer.concat([Buffer.from('RLOGIN_ECHO:'), data]))
      }
    })
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  let output = ''

  const session = new core.RloginSession(
    'rlg-1',
    {
      id: 'rlg-cfg',
      name: 'Legacy-Unix',
      groupId: null,
      protocol: 'rlogin',
      host: '127.0.0.1',
      port,
      username: 'opsadmin',
      authType: 'password',
      terminal: { termType: 'vt100' },
      createdAt: 0,
      updatedAt: 0
    },
    {
      onData: (d) => { output += d },
      onStatus: () => {}
    }
  )

  try {
    const res = await session.connect(100, 32)
    console.log(`[benchmark] Rlogin connect latency: ${res.latencyMs}ms (TCP ${res.tcpLatencyMs}ms)`)
    assert.ok(res.latencyMs < 100, `Expected Rlogin connect <100ms, got ${res.latencyMs}ms`)
    assert.ok(receivedHandshake.includes('\0opsadmin\0vt100/38400\0'))

    session.write('uname\r')
    for (let i = 0; i < 20; i++) {
      if (output.includes('RLOGIN_ECHO:uname')) break
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.ok(output.includes('RLOGIN_ECHO:uname'))
  } finally {
    session.disconnect()
    server.close()
  }
})

test('ModemTransferManager transfers binary files cleanly via XMODEM-1K, YMODEM, and ZMODEM', async () => {
  const createLoopbackPair = () => {
    let interceptA = null
    let interceptB = null
    const makeSession = (tabId, isA) => ({
      tabId,
      protocol: 'serial',
      writeRaw(buf) {
        const copy = Buffer.from(buf)
        setImmediate(() => {
          if (isA) interceptB?.(copy)
          else interceptA?.(copy)
        })
      },
      setRawInterceptor(fn) {
        if (isA) interceptA = fn
        else interceptB = fn
      },
      trace() {}
    })
    return [makeSession('a', true), makeSession('b', false)]
  }

  const payload = crypto.randomBytes(3500)
  const srcPath = path.join(tmpDir, 'firmware.bin')
  await fs.writeFile(srcPath, payload)
  const expectedHash = crypto.createHash('sha256').update(payload).digest('hex')

  // 1. YMODEM (preserves exact byte size + filename)
  {
    const [sessA, sessB] = createLoopbackPair()
    const mgrA = new core.ModemTransferManager(() => {})
    const mgrB = new core.ModemTransferManager(() => {})
    const recvDir = path.join(tmpDir, 'ymodem-out')
    await fs.mkdir(recvDir, { recursive: true })
    const [sendRes, recvRes] = await Promise.all([
      mgrA.sendFile(sessA, 'ymodem', srcPath, 1024),
      mgrB.receiveFile(sessB, 'ymodem', recvDir)
    ])
    assert.equal(sendRes.ok, true, sendRes.error)
    assert.equal(recvRes.ok, true, recvRes.error)
    const got = await fs.readFile(recvRes.savedPath)
    assert.equal(crypto.createHash('sha256').update(got).digest('hex'), expectedHash)
  }

  // 2. ZMODEM (rz / sz framing + ZDLE escaping + CRC-16)
  {
    const [sessA, sessB] = createLoopbackPair()
    const mgrA = new core.ModemTransferManager(() => {})
    const mgrB = new core.ModemTransferManager(() => {})
    const recvDir = path.join(tmpDir, 'zmodem-out')
    await fs.mkdir(recvDir, { recursive: true })
    const [sendRes, recvRes] = await Promise.all([
      mgrA.sendFile(sessA, 'zmodem', srcPath, 1024),
      mgrB.receiveFile(sessB, 'zmodem', recvDir)
    ])
    assert.equal(sendRes.ok, true, sendRes.error)
    assert.equal(recvRes.ok, true, recvRes.error)
    const got = await fs.readFile(recvRes.savedPath)
    assert.equal(crypto.createHash('sha256').update(got).digest('hex'), expectedHash)
  }

  // 3. XMODEM-1K (1024-byte blocks with 0x1A padding)
  {
    const exact1kPayload = crypto.randomBytes(2048)
    const xSrc = path.join(tmpDir, 'xmodem-2k.bin')
    const xDst = path.join(tmpDir, 'xmodem-out.bin')
    await fs.writeFile(xSrc, exact1kPayload)
    const [sessA, sessB] = createLoopbackPair()
    const mgrA = new core.ModemTransferManager(() => {})
    const mgrB = new core.ModemTransferManager(() => {})
    const [sendRes, recvRes] = await Promise.all([
      mgrA.sendFile(sessA, 'xmodem', xSrc, 1024),
      mgrB.receiveFile(sessB, 'xmodem', xDst)
    ])
    assert.equal(sendRes.ok, true, sendRes.error)
    assert.equal(recvRes.ok, true, recvRes.error)
    const got = await fs.readFile(xDst)
    assert.equal(
      crypto.createHash('sha256').update(got).digest('hex'),
      crypto.createHash('sha256').update(exact1kPayload).digest('hex')
    )
  }
})
