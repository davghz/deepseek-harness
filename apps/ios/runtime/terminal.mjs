/** Interactive PTY transport for the iPhone's signed dsh-pty relay. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { getSystemErrorName } from 'node:util'
import { SubprocessError } from '@deepseek-ai/dsh-subprocess'

const helper = fileURLToPath(new URL('../../../../dsh-pty', import.meta.url))
const signals = new Set(['SIGINT', 'SIGTERM', 'SIGKILL', 'SIGTSTP', 'SIGHUP'])

export function iosShell() {
  return existsSync('/var/jb/usr/bin/zsh') ? '/var/jb/usr/bin/zsh' : '/var/jb/bin/sh'
}

function terminalEnv(spec, env) {
  const fallback = ['/var/jb/usr/bin', '/var/jb/bin', ...(env.PATH ?? '/usr/bin:/bin').split(':')]
  const path = spec.env?.PATH ?? [...new Set(fallback)].join(':')
  const color = spec.terminalType === 'xterm-256color' ? { COLORTERM: 'truecolor' } : {}
  return { ...color, SHELL: iosShell(), LANG: 'en_US.UTF-8', ...env, PATH: path, TERM: spec.terminalType }
}

function dimension(n) {
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError('Invalid PTY dimension')
  return String(n)
}

function failure(message, code = 'SUBPROCESS_RUNNER_IPC_FAILED') {
  return new SubprocessError('iOS terminal: ' + message, code)
}

/**
 * The native relay owns the slave, the child and its foreground group.
 * Only relay commands and replies travel over fd 3. Terminal data can never
 * satisfy a pending command or spoof a launch or process exit.
 */
export function spawnIosTerminal(spec, env, terminals) {
  spec.signal?.throwIfAborted()
  const args = [dimension(spec.cols), dimension(spec.rows), ...spec.argv]
  const child = spawn(helper, args, {
    cwd: spec.cwd,
    env: terminalEnv(spec, env),
    stdio: ['pipe', 'pipe', 'ignore', 'pipe'],
  })
  const control = child.stdio[3]
  const ready = Promise.withResolvers()
  const outcome = Promise.withResolvers()
  const stopped = Promise.withResolvers()
  const output = new PassThrough()
  const requests = []
  const writes = new Set()
  let pid
  let exit
  let error
  let closing = false
  let revision = 0
  let buffer = ''

  function command(line, reply) {
    if (closing || exit || error) return Promise.reject(failure('Terminal is closed'))
    const request = Promise.withResolvers()
    requests.push({ ...request, reply })
    control.write(line + '\n')
    return request.promise
  }

  function stop() {
    if (!closing) {
      closing = true
      // Finish draining queued bytes even when a discarded view stopped reading.
      child.stdout.resume()
      if (!exit && !control.destroyed) {
        const grace = Number.isInteger(spec.graceMs) && spec.graceMs >= 0 ? Math.min(spec.graceMs, 2147483647) : 250
        control.write('CLOSE ' + grace + '\n')
      }
    }
    return stopped.promise
  }

  function fail(reason) {
    if (exit || error) return
    error = reason
    stop()
  }

  const handle = {
    get pid() { return pid },
    output,
    done: outcome.promise,
    write(data) {
      if (closing || exit || error) return Promise.reject(failure('Terminal is closed'))
      revision++
      const write = Promise.withResolvers()
      writes.add(write)
      child.stdin.write(data, err => {
        writes.delete(write)
        if (err) write.reject(err)
        else write.resolve()
      })
      return write.promise
    },
    async resize(cols, rows) {
      await command('RESIZE ' + dimension(cols) + ' ' + dimension(rows), 'RESIZED')
    },
    async inspectForeground() {
      if (closing || exit) return undefined
      const processGroupId = await command('INSPECT', 'FOREGROUND')
      if (processGroupId > 1) return { processGroupId, inputWaiting: false }
    },
    inspectActivity() {
      // iOS provides no prompt or background-job evidence for idle reclamation.
      return Promise.resolve({ state: 'unknown', revision })
    },
    async signalForeground(signal) {
      if (!signals.has(signal)) throw new RangeError('Unsupported PTY signal')
      revision++
      return command('SIGNAL ' + constants.signals[signal], 'SIGNALED')
    },
    terminate: stop,
    terminateForHostExit() {
      // fd 3 EOF triggers native cleanup even on synchronous process exit.
      control.destroy()
      child.stdin.destroy()
    },
  }

  function abort() {
    fail(spec.signal.reason)
  }

  function dispatch(line) {
    const fields = /^([A-Z]+)(?: (\d+))?(?: (\d+))?$/.exec(line)
    if (!fields) throw failure('Invalid control message')
    const [, type, first, second] = fields
    const value = Number(first)
    if ((type !== 'RESIZED' && !Number.isSafeInteger(value)) || (type !== 'EXIT' && second !== undefined)) {
      throw failure('Invalid control fields')
    }
    if (type === 'ERROR') {
      const code = value === constants.errno.ENOENT ? 'SUBPROCESS_SPAWN_NOT_FOUND' : 'SUBPROCESS_SPAWN_FAILED'
      throw failure('Launch failed (' + getSystemErrorName(-value) + ')', code)
    }
    if (type === 'READY' && pid === undefined && value > 1) {
      if (closing || error) return
      pid = value
      spec.signal?.removeEventListener('abort', abort)
      ready.resolve(handle)
      return
    }
    if (type === 'EXIT' && second !== undefined && !exit) {
      const signo = Number(second)
      const signal = Object.keys(constants.signals).find(key => constants.signals[key] === signo)
      exit = { exitCode: signo === 0 ? value : null, signal: signal ?? null }
      return
    }
    // Replies arrive in command order. A failed ioctl rejects only that request.
    const request = requests[0]
    if (!request || (type !== request.reply && type !== 'FAILED')) throw failure('Unexpected relay reply')
    if (type === 'FAILED') request.reject(failure('Operation failed (' + getSystemErrorName(-value) + ')'))
    else request.resolve(value)
    requests.shift()
  }

  terminals.add(handle)
  spec.signal?.addEventListener('abort', abort, { once: true })
  child.on('error', cause => fail(failure('Unable to start dsh-pty (' + cause.code + ')', 'SUBPROCESS_PTY_UNAVAILABLE')))
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  child.stdout.on('data', bytes => {
    if (!output.destroyed && !output.write(bytes) && !closing) child.stdout.pause()
  })
  output.on('drain', () => child.stdout.resume())
  output.on('close', () => child.stdout.resume())
  control.on('error', fail)
  control.setEncoding('ascii')
  control.on('data', text => {
    try {
      const lines = (buffer + text).split('\n')
      buffer = lines.pop()
      if (buffer.length > 80) throw failure('Invalid relay frame')
      for (const line of lines) dispatch(line)
    } catch (reason) {
      fail(reason)
    }
  })
  child.once('close', () => {
    closing = true
    spec.signal?.removeEventListener('abort', abort)
    output.end()
    const reason = error ?? failure('Terminal relay closed')
    for (const request of requests.splice(0)) request.reject(reason)
    for (const write of writes) write.reject(reason)
    writes.clear()
    if (pid === undefined) ready.reject(reason)
    else if (error || !exit) outcome.reject(reason)
    else outcome.resolve(exit)
    terminals.delete(handle)
    stopped.resolve()
  })
  return ready.promise
}
