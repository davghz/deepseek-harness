/** Verify kernel locking and the process launcher inside the packaged Node runtime. */
import assert from 'node:assert/strict'
import { execFileSync, fork, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { accessSync, constants } from 'node:fs'
import { open, mkdtemp, rm, symlink, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const require = createRequire(import.meta.url)
const root = dirname(process.execPath)
const load = (name, entry = 'index.js') =>
  import(pathToFileURL(join(root, 'node_modules', name, 'lib', entry)))

async function deviceModels() {
  const { iosProfiles, routes } = await load('@deepseek-ai/dsh-llm-pi-ai', 'device-models.mjs')
  const providers = iosProfiles({})
  for (const route of routes) {
    let installed = true
    try {
      accessSync(route.command, constants.X_OK)
    } catch (error) {
      assert(['ENOENT', 'EACCES'].includes(error.code))
      installed = false
    }
    assert.equal(Object.hasOwn(providers, route.provider), installed && process.getuid() === 501)
  }
  console.log('PASS built-in device providers:', Object.keys(providers).join(', '))
}

async function storage() {
  const { Context } = await load('@deepseek-ai/cordis')
  const { tryLockExclusive } = await load('@deepseek-ai/node-addon-system', 'flock.js')
  const first = await open('test.lock', 'w')
  const second = await open('test.lock', 'r+')
  try {
    await tryLockExclusive(first.fd)
    await assert.rejects(tryLockExclusive(second.fd),
      e => e.errno === 35 && e.syscall === 'flock' && ['EAGAIN', 'EWOULDBLOCK'].includes(e.code))
    await first.close()
    await tryLockExclusive(second.fd)
    await assert.rejects(tryLockExclusive(-1), RangeError)
  } finally {
    await Promise.all([first.close(), second.close()])
  }

  const { JsonlSessionPersistence } = await load('@deepseek-ai/dsh-session-persistence-jsonl')
  const { buildSessionHeader } = await load('@deepseek-ai/dsh-session')
  const config = { root: resolve('sessions') }
  const sessions = new JsonlSessionPersistence(new Context(), config)
  const header = buildSessionHeader(randomUUID(), { cwd: process.cwd() })
  const writer = await sessions.create(header)
  await writer.flush()
  await writer.close()
  const reopened = await new JsonlSessionPersistence(new Context(), config).open(header.id, 'write')
  assert.equal(reopened.header.id, header.id)
  assert.equal((await reopened.read()).events.length, 0)
  await reopened.close()

  // v3 to v4 publication verifies the new generation without a Worker.
  const { releasedV3SessionFormatCodec } = await load('@deepseek-ai/dsh-session-format-v2-to-v3')
  const legacy = new JsonlSessionPersistence(new Context(), {
    root: resolve('legacy'), compression: 'none'
  })
  const previous = releasedV3SessionFormatCodec.encodeHeader({
    ...header, version: 3, delegationDepth: 0
  }, 0)
  const currentFile = legacy.locate(header).path
  await mkdir(dirname(currentFile), { recursive: true })
  const legacyFile = join(dirname(currentFile), 'session.v3.jsonl')
  await writeFile(legacyFile, JSON.stringify(previous) + '\n')
  const migrated = await legacy.open(header.id, 'write')
  assert.equal(migrated.header.version, 4)
  await migrated.close()
  assert.equal(JSON.parse(await readFile(currentFile, 'utf8')).version, 4)
  assert.equal(JSON.parse(await readFile(legacyFile, 'utf8')).version, 3)

  const db = new DatabaseSync(':memory:')
  try {
    assert.equal(db.prepare('SELECT 42 AS result').get().result, 42)
  } finally {
    db.close()
  }

  const { LocalSandboxProvider } = await load('@deepseek-ai/dsh-sandbox-local')
  const sandbox = new LocalSandboxProvider(new Context(), {
    runnerCommand: [], runnerFailureSignatures: [], probeTimeoutMs: 5000
  })
  const policy = { mode: 'workspace-write', workspaceRoot: process.cwd() }
  assert.equal(await sandbox.describe(), undefined)
  await assert.rejects(sandbox.confine(['true'], policy), { code: 'SANDBOX_UNAVAILABLE' })

  const { SandboxedFileSystem } = await load('@deepseek-ai/dsh-fs-sandbox')
  const ctx = new Context()
  ctx.provide('sandboxPolicy', { defaultMode: policy.mode, resolve: () => policy })
  const fs = new SandboxedFileSystem(ctx, { cwd: process.cwd(), diffBasisMaxBytes: 1048576 })
  // The temporary directory is itself writable under workspace-write.
  // Only ask the path checker about this link, never write through it.
  await symlink('/usr/bin', 'alias')
  const target = { displayPath: resolve('allowed') }
  assert.equal((await fs.checkedTarget(target)).displayPath, target.displayPath)
  await assert.rejects(fs.checkedTarget({ displayPath: resolve('alias/denied') }), { code: 'FS_SANDBOX_DENIED' })

  const { LocalSubprocessRuntime } = await load('@deepseek-ai/dsh-subprocess-local')
  await assert.rejects(LocalSubprocessRuntime.prototype.spawnTerminal({}),
    { code: 'SUBPROCESS_PTY_UNAVAILABLE' })
  console.log('PASS  Lock contention and release, JSONL round trip and v3 migration, SQLite and sandbox checks')
}

const sample = ['a b', '', '"quotes"', '--single-threaded', '$(echo literal)', '🐋']
const [mode, ...args] = process.argv.slice(2)
const clean = { PATH: '/usr/bin:/bin', HOME: process.env.HOME, TMPDIR: process.env.TMPDIR }

function verify() {
  assert.equal(process.version, 'v26.13.0')
  assert.equal(process.platform, 'ios')
  const preload = join(root, 'ios.cjs')
  for (const flag of ['--single-threaded', '--expose-internals', '--require', preload]) {
    assert.equal(process.execArgv.filter(arg => arg === flag).length, 1, flag)
  }
  assert.equal(typeof require('internal/modules/esm/loader').getOrInitializeCascadedLoader, 'function')
  assert.equal(typeof require('internal/modules/cjs/loader').Module._resolveFilename, 'function')
  const paths = (process.env.DYLD_INSERT_LIBRARIES || '').split(':')
  assert.equal(paths.filter(path => path.endsWith('/libios-posix-compat.dylib')).length, 1)
}

// Exercise the actual DSH execution provider with the control pipe used by PTC.
async function dshSubprocess() {
  const { Context } = await load('@deepseek-ai/cordis')
  const { LocalSubprocessRuntime } = await load('@deepseek-ai/dsh-subprocess-local')
  const runtime = new LocalSubprocessRuntime(new Context())
  const executable = await runtime.resolveExecutable(process.execPath)
  const handle = runtime.spawn({
    argv: [executable, '--experimental-vm-modules', import.meta.filename, 'control', ...sample],
    cwd: process.cwd(), env: { DYLD_INSERT_LIBRARIES: undefined },
    graceMs: 2000, stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', control: 'pipe' }
  })
  const timer = setTimeout(() => handle.terminate(), 10000)
  try {
    handle.stdout.resume()
    handle.stderr.pipe(process.stderr, { end: false })
    let reply = ''
    handle.control.setEncoding('utf8').on('data', data => { reply += data })
    const received = once(handle.control, 'end')
    handle.control.end('ping')
    const [outcome] = await Promise.all([handle.done, received])
    assert.equal(outcome.exitCode, 0)
    assert.equal(reply, 'pong')
    await handle.waitForExit()
  } finally {
    clearTimeout(timer)
    await runtime.disposeManagedProcesses()
  }
}

async function main() {
  verify()
  if (mode !== undefined) {
    assert(['leaf', 'child', 'control', 'ipc'].includes(mode))
    assert.deepEqual(args, sample)
  }
  if (mode === 'leaf') {
    console.log('leaf')
    return
  }
  if (mode === 'child') {
    const grandchild = spawnSync(process.execPath, [import.meta.filename, 'leaf', ...sample],
      { env: clean, encoding: 'utf8', timeout: 10000 })
    assert.ifError(grandchild.error)
    assert.equal(grandchild.status, 0)
    assert.equal(grandchild.stdout.trim(), 'leaf')
    console.log('child')
    return
  }
  if (mode === 'control') {
    const { openInheritedControlChannel } = await load('@deepseek-ai/dsh-subprocess', 'control.js')
    const channel = openInheritedControlChannel()
    let request = ''
    channel.setEncoding('utf8').on('data', data => { request += data })
    await once(channel, 'end')
    assert.equal(request, 'ping')
    channel.end('pong')
    return
  }
  if (mode === 'ipc') {
    const [ping] = await once(process, 'message')
    assert.equal(ping, 'ping')
    process.send('pong')
    return
  }
  // Match the DSH patterns, including explicit args with no execArgv.
  const child = spawn(process.execPath, [import.meta.filename, 'child', ...sample], {
    env: clean, stdio: ['ignore', 'pipe', 'inherit'], timeout: 25000
  })
  let stdout = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  assert.deepEqual(await once(child, 'close'), [0, null])
  assert.equal(stdout.trim(), 'child')
  assert.equal(execFileSync(process.execPath, ['--experimental-vm-modules', import.meta.filename, 'leaf', ...sample],
    { encoding: 'utf8', timeout: 10000 }).trim(), 'leaf')
  for (const options of [{}, { execArgv: [], env: clean }]) {
    const worker = fork(import.meta.filename, ['ipc', ...sample], { ...options, timeout: 15000 })
    const closed = once(worker, 'close')
    const replies = []
    worker.on('message', message => replies.push(message))
    worker.send('ping')
    assert.deepEqual(await closed, [0, null])
    assert.deepEqual(replies, ['pong'])
  }
  await dshSubprocess()
  const stub = spawnSync(join(root, 'no-plugins'), ['list'], {
    env: clean, encoding: 'utf8', timeout: 10000
  })
  assert.ifError(stub.error)
  assert.equal(stub.status, 2)
  assert.match(stub.stderr, /pnpm plugin management/)
  const sh = '/var/jb/bin/sh'
  assert.equal(execFileSync(sh, ['-c', 'printf ok'], { encoding: 'utf8' }), 'ok')
  console.log('PASS explicit spawn, nested spawnSync, execFileSync, fork IPC (default + empty execArgv), argv, DSH control fd 7, pnpm refusal and non-Node spawn')
}

if (mode) {
  await main()
} else {
  const original = process.cwd()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-test-'))
  try {
    const workspace = join(dir, 'workspace')
    await mkdir(workspace)
    process.chdir(workspace)
    clean.HOME = clean.TMPDIR = dir
    await deviceModels()
    await storage()
    await main()
  } finally {
    process.chdir(original)
    await rm(dir, { recursive: true, force: true })
  }
}
