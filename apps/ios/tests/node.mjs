/** Verify kernel locking and the process launcher inside the packaged Node runtime. */
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { open, mkdtemp, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

const root = dirname(process.execPath)
if (process.argv[2] === 'child') {
  assert.equal(process.execArgv.filter(flag => flag === '--single-threaded').length, 1)
  assert.equal(process.execArgv.filter(flag => flag === '--require').length, 1)
  process.send({ version: process.version, platform: process.platform })
  process.disconnect()
} else {
  const { tryLockExclusive } = await import(pathToFileURL(join(
    root, 'node_modules/@deepseek-ai/node-addon-system/lib/flock.js')))
  const dir = await mkdtemp(join(tmpdir(), 'dsh-test-'))
  try {
    const file = join(dir, 'same-file')
    const a = await open(file, 'w+')
    const b = await open(file, 'r+')
    try {
      await tryLockExclusive(a.fd)
      await assert.rejects(tryLockExclusive(b.fd), e => ['EAGAIN', 'EWOULDBLOCK'].includes(e.code))
      await a.close()
      await tryLockExclusive(b.fd)
      await assert.rejects(tryLockExclusive(-1), RangeError)
    } finally {
      await a.close()
      await b.close()
    }
    console.log('PASS  Lock contention, release, reacquisition and invalid descriptor')
    const version = execFileSync(process.execPath, ['-p', 'process.version'], { encoding: 'utf8' })
    assert.equal(version.trim(), process.version)
    const child = fork(import.meta.filename, ['child'], { timeout: 10000 })
    const exit = once(child, 'exit')
    const messages = []
    child.on('message', result => messages.push(result))
    assert.deepEqual(await exit, [0, null])
    assert.deepEqual(messages, [{ version: 'v26.13.0', platform: 'ios' }])
    console.log('PASS  execFileSync, fork flags, IPC and exit')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
