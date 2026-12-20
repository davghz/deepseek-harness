/** Use the installed CLIs for text requests when a built-in provider has no Harness credential. */
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LlmError } from '@deepseek-ai/dsh-llm'

function invalidReply() {
  return new LlmError('The installed CLI did not return a complete text reply. Check its version and sign-in.', 'INVALID_RESPONSE')
}

function parse(line) {
  try {
    return JSON.parse(line)
  } catch {
    // A JSON parser diagnostic can include private output.
    throw invalidReply()
  }
}

/** Fixed device commands and the only result fields accepted from each CLI. */
export const routes = [
  {
    provider: 'anthropic', displayName: 'Anthropic', name: 'Claude Code',
    command: '/var/jb/usr/bin/claude',
    status: ['auth', 'status', '--json'],
    signedIn: output => parse(output)?.loggedIn === true,
    args: model => ['--print', '--model', model, '--output-format', 'json', '--no-session-persistence',
      '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', 'user', '--tools', ''],
    answer(output) {
      const result = parse(output)
      if (result?.type !== 'result' || result.subtype !== 'success' || result.is_error !== false) throw invalidReply()
      return result.result
    },
  },
  {
    provider: 'openai-codex', displayName: 'OpenAI Codex', name: 'Codex',
    command: '/var/jb/usr/bin/codex',
    status: ['login', 'status'],
    // codex login status uses its exit code and writes the human report to stderr.
    signedIn: () => true,
    args: model => ['exec', '--model', model, '--skip-git-repo-check', '--ignore-user-config', '--ephemeral',
      '--sandbox', 'read-only', '--json', '-c', 'features.shell_tool=false', '-c', 'web_search="disabled"', '-'],
    answer(output) {
      let answer
      let completed = false
      for (const line of output.trim().split('\n')) {
        const event = parse(line)
        if (!event?.type || completed || event.type === 'turn.failed' || event.type === 'error') throw invalidReply()
        if (event.type === 'item.completed' && event.item?.type === 'agent_message') answer = event.item.text
        if (event.type === 'turn.completed') completed = true
      }
      if (!completed) throw invalidReply()
      return answer
    },
  },
]

function transcript({ system, messages }) {
  const history = []
  if (system) history.push({ role: 'system', text: system })
  for (const message of messages) {
    const parts = []
    for (const block of message.content) {
      if (block.type === 'text') parts.push(block.text)
      else if (block.type === 'tool-call') parts.push(JSON.stringify({ tool: block.name, arguments: block.arguments }))
      else if (block.type !== 'reasoning' && block.type !== 'tool-addition' && block.type !== 'tool-removal') {
        throw new LlmError('Device CLI models accept text only. Choose another model for attachments.', 'UNSUPPORTED_CONTENT')
      }
    }
    if (parts.length) history.push({ role: message.role, text: parts.join('\n') })
  }
  return 'Reply to the last request in this conversation as text. No tools are available.\n' + JSON.stringify(history)
}

// No workspace path, shell interpolation, inherited API keys or raw command diagnostics.
function invoke(command, args, cwd, home, input, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    let writeFailed = false
    const child = execFile(command, args, {
      cwd, env: {
        HOME: home, USER: 'mobile', LOGNAME: 'mobile', TMPDIR: cwd, LANG: 'en_US.UTF-8',
        PATH: '/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin', SHELL: '/var/jb/usr/bin/zsh',
      },
      timeout: input ? 180000 : 15000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout) => {
      signal?.removeEventListener('abort', stop)
      process.off('exit', stop)
      if (signal?.aborted) reject(signal.reason)
      else if (error || writeFailed) resolve(null)
      else resolve(stdout)
    })
    function stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    process.once('exit', stop)
    signal?.addEventListener('abort', stop, { once: true })
    child.stdin?.on('error', () => {
      writeFailed = true
      stop()
    })
    child.stdin?.end(input)
  })
}

function installedRoutes() {
  if (process.platform !== 'ios' || process.getuid() !== 501) return []
  return routes.filter(route => {
    try {
      accessSync(route.command, constants.X_OK)
      return true
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EACCES') return false
      throw error
    }
  })
}

/** Supply missing built-in catalogs in memory. User profiles and model selections win. */
export function iosProfiles(providers, installed = installedRoutes()) {
  const defaults = installed.map(({ provider, displayName }) => [provider, { displayName }])
  return { ...Object.fromEntries(defaults), ...providers }
}

/** Never redirect custom endpoints, models, or requests that have their own credentials. */
export async function deviceLogin(profile, model, models, apiKey, signal, catalogModels, installed = installedRoutes()) {
  if (apiKey !== undefined || profile.apiKeyEnv !== undefined || profile.headers || profile.api || profile.baseURL) return
  const route = installed.find(item => item.provider === profile.provider)
  if (!route || model.provider !== profile.provider || model.headers) return
  const builtin = catalogModels(profile.provider).get(model.id)
  if (!builtin || model.api !== builtin.api || model.baseUrl !== builtin.baseUrl) return
  if (await models.getAuth(model, { signal }) !== undefined) return
  return route
}

/** The CLI owns the login and refresh. Never retry a prompt under a second account. */
export async function* deviceReply(route, options) {
  const { signal, model } = options
  signal?.throwIfAborted()
  if (options.provider !== route.provider || !/^[a-z0-9][a-z0-9.-]*$/.test(model)) {
    throw new LlmError('Choose a built-in model in the model picker.', 'UNKNOWN_MODEL')
  }
  const input = transcript(options)
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-device-'))
  try {
    for (const home of ['/var/jb/var/mobile', '/var/mobile']) {
      const status = await invoke(route.command, route.status, cwd, home, '', signal)
      if (status === null || !route.signedIn(status)) continue
      const result = await invoke(route.command, route.args(model), cwd, home, input, signal)
      if (result === null) throw new LlmError(route.name + ' failed. Check model access, CLI sign-in and connection.', 'UNKNOWN')
      const text = route.answer(result)
      if (typeof text !== 'string' || !text.trim()) throw invalidReply()
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    throw new LlmError('Sign in to ' + route.name + ' as mobile on this iPhone first.', 'MISSING_CREDENTIAL')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
