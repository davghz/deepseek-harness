/** Exercise the signed PTY relay through the same provider as the Web terminal. */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const load = name => import(pathToFileURL(join(dirname(process.execPath), 'node_modules', name, 'lib/index.js')))
const { Context } = await load('@deepseek-ai/cordis')
const { LocalSubprocessRuntime } = await load('@deepseek-ai/dsh-subprocess-local')
const shell = process.platform === 'ios' ? '/var/jb/bin/sh' : '/bin/sh'
const workspace = await mkdtemp(join(tmpdir(), 'dsh-terminal-'))
const ctx = new Context()
const spec = {
  cwd: workspace, cols: 81, rows: 25, terminalType: 'xterm-256color', graceMs: 250,
  env: {
    HOME: workspace, TMPDIR: workspace, ZDOTDIR: workspace,
    PATH: '/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin', DYLD_INSERT_LIBRARIES: undefined,
  },
}

async function withShell(script, check) {
  const handle = await ctx.subprocess.spawnTerminal({ ...spec, argv: [shell, '-c', script] })
  const settled = Promise.allSettled([handle.done])
  const lines = createInterface({ input: handle.output, crlfDelay: Infinity })
  try {
    assert(handle.pid > 1)
    await check(handle, lines[Symbol.asyncIterator]())
  } finally {
    lines.close()
    await handle.terminate()
    const [result] = await settled
    if (result.status === 'rejected') throw result.reason
    // Signal zero only tests for existence. The relay must already have waited for the child.
    assert.throws(() => process.kill(handle.pid, 0), { code: 'ESRCH' })
  }
}

async function exercise() {
  await ctx.plugin(LocalSubprocessRuntime)
  const runtime = ctx.subprocess
  const { defaultShell } = await runtime.terminalEnvironment()
  assert(['/var/jb/usr/bin/zsh', '/var/jb/bin/sh'].includes(defaultShell))
  // A brand-new ZDOTDIR otherwise opens the zsh setup wizard before the prompt.
  await writeFile(join(workspace, '.zshrc'), '', { flag: 'wx' })
  const interactive = await runtime.resolveExecutable(defaultShell)
  const session = await runtime.spawnTerminal({ ...spec, argv: [interactive, '-i'], shellActivity: true })
  const result = Promise.allSettled([session.done])
  let output = ''
  session.output.setEncoding('utf8')
  session.output.on('data', chunk => { output += chunk })
  try {
    await session.write("printf 'dsh_%s\\n' interactive_ok\rexit 0\r")
    assert.equal((await session.done).exitCode, 0)
    assert(output.includes('dsh_interactive_ok'))
  } finally {
    await session.terminate()
    await result
  }
  console.log('PASS interactive default shell and command input')
  const shellSpec = { ...spec, argv: [shell, '-c', 'read -r line'] }
  await assert.rejects(runtime.spawnTerminal({ ...spec, argv: [] }), { code: 'SUBPROCESS_INVALID_ARGV' })
  await assert.rejects(runtime.spawnTerminal({ ...shellSpec, cols: 0 }), RangeError)
  await assert.rejects(runtime.spawnTerminal({ ...spec, argv: [join(workspace, 'missing')] }),
    { code: 'SUBPROCESS_SPAWN_NOT_FOUND' })
  const controller = new AbortController()
  const launch = runtime.spawnTerminal({ ...shellSpec, signal: controller.signal })
  controller.abort()
  await assert.rejects(launch, { name: 'AbortError' })
  console.log('PASS PTY rejected empty argv, invalid size, missing program and cancelled launch')

  // Read the size through the slave. Python is also available on test devices without stty.
  await withShell(`
    set -e
    size() {
      if command -v stty >/dev/null; then stty size
      else python3 -IS -c 'import os; w,h=os.get_terminal_size(0); print(h,w)'
      fi
    }
    test -t 0 && test -t 1 && test -t 2 || exit 8
    printf 'ready %s %s\\n' "$TERM" "$(size)"
    IFS= read -r line
    printf 'received <%s> %s\\n' "$line" "$(size)"
    exit 7
  `, async (handle, lines) => {
    assert.equal((await lines.next()).value, 'ready xterm-256color 25 81')
    assert.equal((await handle.inspectForeground())?.processGroupId, handle.pid)
    await assert.rejects(handle.signalForeground('SIGKILL'), { code: 'SUBPROCESS_RUNNER_IPC_FAILED' })
    await assert.rejects(handle.resize(65536, 20), RangeError)
    await handle.resize(103, 32)
    await handle.write('hello 🌎\r')
    const tail = await Array.fromAsync(lines)
    assert.equal(tail.at(-1), 'received <hello 🌎> 32 103')
    assert.deepEqual(await handle.done, { exitCode: 7, signal: null })
    await assert.rejects(handle.write('closed'), { code: 'SUBPROCESS_RUNNER_IPC_FAILED' })
  })
  console.log('PASS terminal descriptors, foreground, UTF-8 I/O, resize, output drain and exit status')

  await withShell('trap "" TERM; echo ready; read -r line', async (handle, lines) => {
    assert.equal((await lines.next()).value, 'ready')
    await Promise.all([handle.terminate(), handle.terminate()])
    assert.equal((await handle.done).signal, 'SIGKILL')
  })
  console.log('PASS idempotent PTY shutdown reaped a shell ignoring SIGTERM')
}

// The provider owns in-flight launches even if the harness deadline expires.
// Bound teardown separately so a stuck relay cannot hold up the entire suite.
const timeout = AbortSignal.timeout(30000)
const limit = setTimeout(() => {
  console.error('PTY cleanup did not finish within 35 seconds')
  process.exit(1)
}, 35000)
try {
  await Promise.race([exercise(), new Promise((_, reject) => {
    timeout.addEventListener('abort', () => reject(timeout.reason), { once: true })
  })])
} finally {
  await ctx.fiber.dispose()
  await rm(workspace, { recursive: true, force: true })
  clearTimeout(limit)
}
