/** Use the installed CLIs when a built-in provider has no Harness credential. */
import { execFile, spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Ajv from 'ajv'
import { LlmError } from '@deepseek-ai/dsh-llm'

function invalidReply() {
  return new LlmError('The installed CLI did not return a complete response. Check its version and sign-in.', 'INVALID_RESPONSE')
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
    args: model => ['--print', '--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--verbose', '--include-partial-messages', '--no-session-persistence',
      '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', 'user', '--tools', ''],
  },
  {
    provider: 'openai-codex', displayName: 'OpenAI Codex', name: 'Codex',
    command: '/var/jb/usr/bin/codex',
    status: ['login', 'status'],
    // codex login status uses its exit code and writes the human report to stderr.
    signedIn: () => true,
    args: model => ['exec', '--model', model, '--skip-git-repo-check', '--ignore-user-config', '--ephemeral',
      '--sandbox', 'read-only', '--json', '-c', 'features.shell_tool=false', '-c', 'web_search="disabled"', '-'],
  },
]

/** Only the provider's structured response may request a Harness tool. */
const responseSchema = JSON.stringify({
  type: 'object', additionalProperties: false,
  properties: { reply: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'string' } },
  required: ['reply', 'tool', 'arguments'],
})

function activeTools(options) {
  const declared = new Map((options.tools ?? []).map(tool => [tool.name, tool]))
  const active = new Map([...declared].filter(([, tool]) => !tool.deferLoading))
  for (const message of options.messages) {
    if (message.role !== 'developer') continue
    for (const block of message.content) {
      if (block.type === 'tool-removal') active.delete(block.toolName)
      if (block.type === 'tool-addition' && declared.has(block.toolName))
        active.set(block.toolName, declared.get(block.toolName))
    }
  }
  return active
}

// Image contents come only from pi-ai's access-checked, size-limited conversion.
// Keep reasoning, replay signatures, file paths and unused provider fields out.
function transcript(options, converted, tools) {
  const history = []
  const images = []
  const system = converted?.systemPrompt ?? options.system
  if (system) history.push({ role: 'system', text: system })
  for (const message of converted?.messages ?? options.messages) {
    const parts = []
    if (typeof message.content === 'string') parts.push(message.content)
    else for (const block of message.content) {
      if (block.type === 'text') parts.push(block.text)
      else if (block.type === 'tool-call' || block.type === 'toolCall') {
        parts.push(JSON.stringify({ id: block.id, tool: block.name, arguments: block.arguments }))
      } else if (block.type === 'image' && converted && typeof block.data === 'string'
          && /^image\/(png|jpeg|webp|gif)$/.test(block.mimeType)) {
        images.push({ type: 'base64', media_type: block.mimeType, data: block.data })
        parts.push('[Image ' + images.length + ']')
      } else if (!['reasoning', 'thinking', 'redactedThinking', 'tool-addition', 'tool-removal'].includes(block.type)) {
        throw new LlmError('The device command cannot send this type of attachment.', 'UNSUPPORTED_CONTENT')
      }
    }
    if (parts.length) history.push({ role: message.role, toolCallId: message.toolCallId,
      toolName: message.toolName, isError: message.isError, text: parts.join('\n') })
  }
  let instructions = 'Reply to the last request in this conversation as text. No tools are available.'
  if (tools.size) {
    instructions = 'Act as the model for Harness. Use the structured response. Answer in reply with tool and arguments empty, '
      + 'or request one available Harness tool by name with arguments as a JSON object encoded in a string and reply empty. '
      + 'Harness obtains approval and runs tools. Never run a command yourself. Use prior tool results to answer. Available tools: '
      + JSON.stringify([...tools.values()])
  }
  return { text: instructions + '\n' + JSON.stringify(history), images }
}

async function request(route, model, cwd, input, structured) {
  const args = route.args(model)
  if (route.provider === 'anthropic') {
    if (structured) args.push('--json-schema', responseSchema)
    const content = [{ type: 'text', text: input.text }, ...input.images.map(source => ({ type: 'image', source }))]
    return { args, body: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n' }
  }
  const files = []
  if (structured) {
    await writeFile(join(cwd, 'response.json'), responseSchema, { flag: 'wx', mode: 0o600 })
    files.push('--output-schema', 'response.json')
  }
  for (const [i, image] of input.images.entries()) {
    const name = 'input-' + i + '.' + image.media_type.split('/')[1]
    await writeFile(join(cwd, name), Buffer.from(image.data, 'base64'), { flag: 'wx', mode: 0o600 })
    files.push('--image', name)
  }
  args.splice(args.length - 1, 0, ...files)
  return { args, body: input.text }
}

function environment(cwd, home) {
  return {
    HOME: home, USER: 'mobile', LOGNAME: 'mobile', TMPDIR: cwd, LANG: 'en_US.UTF-8',
    PATH: '/var/jb/usr/bin:/var/jb/bin:/usr/bin:/bin', SHELL: '/var/jb/usr/bin/zsh',
  }
}

async function signedIn(route, cwd, home, signal, timeout = 15000) {
  signal?.throwIfAborted()
  const status = await new Promise(resolve => {
    execFile(route.command, route.status, {
      cwd, env: environment(cwd, home), timeout, killSignal: 'SIGKILL', signal,
    }, (error, stdout) => resolve(error ? null : stdout)).stdin?.end()
  })
  signal?.throwIfAborted()
  return status !== null && route.signedIn(status)
}

// Stream records on stdout only. Stop on cancellation, a consumer closing
// the iterator, the adapter's idle timeout, or excessive output. Never expose stderr.
async function* records(route, cwd, home, request, signal) {
  signal?.throwIfAborted()
  const child = spawn(route.command, request.args, {
    cwd, env: environment(cwd, home), stdio: ['pipe', 'pipe', 'ignore'],
  })
  let failed = false
  function stop() {
    failed = true
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  child.on('error', stop)
  child.stdin.on('error', stop)
  const closed = new Promise(resolve => child.once('close', resolve))
  process.once('exit', stop)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    child.stdin.end(request.body)
    let pending = ''
    let bytes = 0
    child.stdout.setEncoding('utf8')
    for await (const chunk of child.stdout) {
      bytes += Buffer.byteLength(chunk)
      if (bytes > 4 * 1024 * 1024) throw invalidReply()
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()
      for (const line of lines) if (line.trim()) yield parse(line)
    }
    const code = await closed
    signal?.throwIfAborted()
    if (failed || code !== 0) throw new LlmError(route.name + ' failed. Check model access, CLI sign-in and connection.', 'UNKNOWN')
    if (pending.trim()) yield parse(pending)
  } finally {
    process.off('exit', stop)
    signal?.removeEventListener('abort', stop)
    stop()
    await closed
  }
}

function* structuredResult(result, tools) {
  if (!result || typeof result.reply !== 'string' || typeof result.arguments !== 'string'
    || typeof result.tool !== 'string') throw invalidReply()
  if (!result.tool) {
    if (!result.reply.trim() || result.arguments) throw invalidReply()
    yield* finalText(result.reply, '')
    return
  }
  const tool = tools.get(result.tool)
  if (!tool || result.reply) throw invalidReply()
  const args = parse(result.arguments)
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw invalidReply()
  const validate = new Ajv({ strict: false, validateFormats: false, ownProperties: true }).compile(tool.parameters)
  if (!validate(args)) throw new LlmError('Invalid device tool arguments.', 'INVALID_TOOL_ARGUMENTS')
  const block = { type: 'tool-call', id: randomUUID(), name: tool.name, arguments: JSON.stringify(args) }
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
  yield { type: 'block-end', index: 0, block }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

function* finalText(text, prefix) {
  if (typeof text !== 'string' || !text.trim() || !text.startsWith(prefix)) throw invalidReply()
  if (!prefix) yield { type: 'block-start', index: 0, blockType: 'text' }
  if (text.length > prefix.length) yield { type: 'text-delta', index: 0, text: text.slice(prefix.length) }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

async function* streamReply(route, cwd, home, request, tools, signal) {
  const claude = route.provider === 'anthropic'
  let text = ''
  let completed = false
  let result
  for await (const event of records(route, cwd, home, request, signal)) {
    if (!event?.type || completed || event.type === 'turn.failed' || event.type === 'error') throw invalidReply()
    if (claude) {
      const delta = event.type === 'stream_event' && event.event?.delta
      if (!tools.size && delta?.type === 'text_delta' && delta.text) {
        if (!text) yield { type: 'block-start', index: 0, blockType: 'text' }
        text += delta.text
        yield { type: 'text-delta', index: 0, text: delta.text }
      }
      if (event.type !== 'result') continue
      if (event.is_error !== false || event.subtype !== 'success') throw invalidReply()
      result = tools.size ? event.structured_output : event.result
      completed = true
    } else {
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') result = event.item.text
      if (event.type === 'turn.completed') completed = true
    }
  }
  if (!completed) throw invalidReply()
  if (tools.size) yield* structuredResult(claude ? result : parse(result), tools)
  else yield* finalText(result, text)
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

const homes = ['/var/jb/var/mobile', '/var/mobile']
const statusChecks = new Map()

/** Settings can share a short-lived boolean. Sending always checks the CLI again. */
export async function iosDeviceStatus(provider, installed = installedRoutes()) {
  const route = installed.find(item => item.provider === provider)
  if (!route) return undefined
  const cached = statusChecks.get(route)
  if (cached && cached.expires > Date.now()) return cached.pending
  const pending = checkStatus(route)
  statusChecks.set(route, { expires: Date.now() + 30000, pending })
  try {
    return await pending
  } catch (error) {
    statusChecks.delete(route)
    throw error
  }
}

async function checkStatus(route) {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-status-'))
  try {
    for (const home of homes) {
      if (await signedIn(route, cwd, home, undefined, 5000)) return true
    }
    return false
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

// A floating alias within a release line is not the newest model in its family.
// Label dated snapshots distinctly while preserving their ids for saved sessions.
export function iosCatalog(provider, models) {
  if (provider !== 'anthropic') return models
  return models.map(model => {
    const date = /-(\d{4})(\d{2})(\d{2})$/.exec(model.id)
    const name = model.name.replace(/ \(latest\)$/i, '')
    return { ...model, name: date ? name + ' (' + date.slice(1).join('-') + ')' : name }
  }).sort((a, b) => {
    const family = id => id.split('-')[1]
    return family(a.id).localeCompare(family(b.id)) ||
      b.name.split(' (')[0].localeCompare(a.name.split(' (')[0], 'en', { numeric: true }) ||
      a.id.localeCompare(b.id)
  })
}

/** Supply missing built-in catalogs in memory. User profiles and model selections win. */
export function iosProfiles(providers, installed = installedRoutes()) {
  const defaults = installed.map(({ provider, displayName }) => [provider, { displayName }])
  return { ...Object.fromEntries(defaults), ...providers }
}

/** Settings and dispatch agree on which models can use the installed CLI. */
export function iosDeviceRoute(profile, model, catalogModels, installed = installedRoutes()) {
  // The schema supplies {} even when a saved model list specifies no headers.
  if (profile.apiKeyEnv !== undefined || Object.keys(profile.headers ?? {}).length ||
      profile.api || profile.baseURL) return
  const route = installed.find(item => item.provider === profile.provider)
  if (!route || model.provider !== profile.provider || Object.keys(model.headers ?? {}).length) return
  const builtin = catalogModels(profile.provider).get(model.id)
  if (!builtin || model.api !== builtin.api || model.baseUrl !== builtin.baseUrl) return
  return route
}

/** Never redirect custom endpoints, models, or requests that have their own credentials. */
export async function deviceLogin(profile, model, models, apiKey, signal, catalogModels, credentials, installed = installedRoutes()) {
  if (apiKey !== undefined) return
  const route = iosDeviceRoute(profile, model, catalogModels, installed)
  if (!route) return
  // A saved profile stays on its original account even if its credential type
  // has no handler. Never try another login after a failed native request.
  if (credentials && (await credentials.list()).some(info => info.providerId === profile.provider)) return
  if (await models.getAuth(model, { signal }) !== undefined) return
  return route
}

/** The CLI owns the login and refresh. Never retry a prompt under a second account. */
export async function* deviceReply(route, options, converted) {
  const { signal, model } = options
  signal?.throwIfAborted()
  if (options.provider !== route.provider || !/^[a-z0-9][a-z0-9.-]*$/.test(model)) {
    throw new LlmError('Choose a built-in model in the model picker.', 'UNKNOWN_MODEL')
  }
  const tools = activeTools(options)
  const input = transcript(options, converted, tools)
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-device-'))
  try {
    for (const home of homes) {
      if (!await signedIn(route, cwd, home, signal)) continue
      const call = await request(route, model, cwd, input, tools.size > 0)
      for await (const chunk of streamReply(route, cwd, home, call, tools, signal)) {
        signal?.throwIfAborted()
        yield chunk
      }
      return
    }
    throw new LlmError('Sign in to ' + route.name + ' as mobile on this iPhone first.', 'MISSING_CREDENTIAL')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
