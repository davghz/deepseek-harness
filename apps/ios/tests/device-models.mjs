/** Keyless checks for the built-in providers in the assembled iPhone runtime. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const load = file => import(pathToFileURL(resolve(process.argv[2], 'node_modules', file)))
const { deviceLogin, deviceReply, iosProfiles, iosDeviceStatus, iosCatalog, routes } =
  await load('@deepseek-ai/dsh-llm-pi-ai/lib/device-models.mjs')
assert.deepEqual(routes.map(row => row.provider), ['anthropic', 'openai-codex'])
const shell = process.platform === 'ios' ? '/var/jb/bin/sh' : '/bin/sh'
const location = mkdtempSync(join(tmpdir(), 'dsh-cli-check-'))
process.env.DSH_TEST_API_KEY = 'private-fixture'

function fake(route, script, status = 'echo \'{"loggedIn":true}\'') {
  return {
    ...route, command: shell, status: ['-c', status],
    args: model => ['-c', script, 'fixture', location, ...route.args(model)],
  }
}

async function reply(adapter, options, converted) {
  const events = []
  for await (const chunk of deviceReply(adapter, options, converted)) events.push(chunk)
  return events
}

const read = name => readFileSync(join(location, name), 'utf8')

function records(route, events) {
  writeFileSync(join(location, 'events'), events.map(event => JSON.stringify(event)).join('\n'))
  return fake(route, [
    'set -e', 'test -z "$DSH_TEST_API_KEY"', 'test "$HOME" = /var/mobile',
    'pwd -P > "$1/directory"', 'cat > "$1/input"', 'printf "%s\\n" "$@" > "$1/args"',
    'if test -f response.json; then cat response.json > "$1/schema"; fi',
    'if test -f input-0.png; then cat input-0.png > "$1/image"; fi',
    'cat "$1/events"',
  ].join('\n'), 'test "$HOME" = /var/mobile || exit 1; echo \'{"loggedIn":true}\'')
}

function answer(route, text, structured) {
  if (route.provider === 'anthropic') {
    return records(route, [
      { type: 'result', subtype: 'success', is_error: false, result: text, structured_output: structured },
    ])
  }
  return records(route, [
    { type: 'item.completed', item: { type: 'reasoning', text: 'private-fixture' } },
    { type: 'item.completed', item: { type: 'agent_message', text: structured ? JSON.stringify(structured) : text } },
    { type: 'turn.completed' },
  ])
}

function textEvents(...deltas) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    ...deltas.map(text => ({ type: 'text-delta', index: 0, text })),
    { type: 'block-end', index: 0, block: { type: 'text', text: deltas.join('') } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function prompt(claude) {
  if (!claude) return read('input')
  const input = JSON.parse(read('input'))
  assert.equal(input.type, 'user')
  assert.equal(input.message.role, 'user')
  return input.message.content[0].text
}

async function verifyTools(route, options) {
  const tool = {
    name: 'lookup', description: 'Look up a label', deferLoading: true,
    parameters: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'], additionalProperties: false },
  }
  const update = type => ({ role: 'developer', content: [{ type, toolName: tool.name }] })
  const request = {
    ...options,
    tools: [tool, { name: 'other', parameters: { type: 'object' } }],
    messages: [update('tool-addition'), ...options.messages],
  }
  const call = { reply: '', tool: tool.name, arguments: '{"label":"example"}' }
  const events = await reply(answer(route, '', call), request)
  const id = events[1].id
  assert(id)
  assert.deepEqual(events, [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id, name: tool.name, argumentsDelta: call.arguments },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: tool.name, arguments: call.arguments } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ])
  const claude = route.provider === 'anthropic'
  const args = read('args').split('\n')
  const flag = args.indexOf(claude ? '--json-schema' : '--output-schema')
  assert(flag > 0)
  const schema = JSON.parse(claude ? args[flag + 1] : read('schema'))
  assert.deepEqual(schema.required, ['reply', 'tool', 'arguments'])
  assert.equal(schema.additionalProperties, false)
  assert(!existsSync(read('directory').trim()))
  assert(prompt(claude).includes(JSON.stringify(tool.parameters)))
  assert(!read('args').includes(tool.description))

  const cancelled = new AbortController()
  const chunks = deviceReply(answer(route, '', call), { ...request, signal: cancelled.signal })
  assert.equal((await chunks.next()).value.type, 'block-start')
  cancelled.abort()
  await assert.rejects(chunks.next(), { name: 'AbortError' })
  assert(!existsSync(read('directory').trim()))
  const failed = { role: 'toolResult', toolCallId: id, toolName: tool.name, isError: true, content: 'failed' }
  await reply(answer(route, 'received'), options, { messages: [failed] })
  const previous = JSON.parse(prompt(claude).split('\n')[1]).at(-1)
  assert.equal(previous.toolName, tool.name)
  assert.equal(previous.isError, true)
  assert.equal(previous.toolCallId, id)

  const structured = { reply: 'complete', tool: '', arguments: '' }
  assert.deepEqual(await reply(answer(route, '', structured), request), textEvents('complete'))
  await assert.rejects(reply(answer(route, '', { ...call, arguments: '{"label":1}' }), request),
    { code: 'INVALID_TOOL_ARGUMENTS' })
  await assert.rejects(reply(answer(route, '', { ...call, tool: 'unknown' }), request), { code: 'INVALID_RESPONSE' })
  await assert.rejects(reply(answer(route, '', call), { ...request, messages: options.messages }),
    { code: 'INVALID_RESPONSE' })
  await assert.rejects(reply(answer(route, '', call), {
    ...request, messages: [...request.messages, update('tool-removal')],
  }), { code: 'INVALID_RESPONSE' })
  assert(!prompt(claude).includes(tool.description))
  const literal = JSON.stringify(call)
  assert.deepEqual(await reply(answer(route, literal), options), textEvents(literal))
}

async function verifyImage(route, options) {
  const bytes = Buffer.from('private image fixture')
  const image = { type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }
  const converted = { messages: [{ role: 'user', content: [{ type: 'text', text: 'describe' }, image] }] }
  assert.deepEqual(await reply(answer(route, 'done'), options, converted), textEvents('done'))
  const claude = route.provider === 'anthropic'
  assert(prompt(claude).includes('[Image 1]'))
  assert(!read('args').includes(image.data))
  if (claude) {
    assert.deepEqual(JSON.parse(read('input')).message.content[1], {
      type: 'image', source: { type: 'base64', media_type: 'image/png', data: image.data },
    })
  } else {
    assert(read('args').includes('--image\ninput-0.png\n'))
    assert(!read('input').includes(image.data))
    assert.deepEqual(readFileSync(join(location, 'image')), bytes)
  }
  assert(!existsSync(read('directory').trim()))
  await assert.rejects(reply(answer(route, 'unused'), options, {
    messages: [{ role: 'user', content: [{ ...image, mimeType: 'application/pdf' }] }],
  }), { code: 'UNSUPPORTED_CONTENT' })
}

// A saved models list passes through Config, which materializes an omitted headers map as {}.
// A raw providers.get() fixture would bypass this part of the Web profile.
async function verifySavedCodex() {
  const { Context } = await load('@deepseek-ai/cordis/lib/index.js')
  const { createLaunchEnvironmentSnapshot } = await load('@deepseek-ai/dsh-launch-environment/lib/index.js')
  const { Config, apply } = await load('@deepseek-ai/dsh-llm-pi-ai/lib/index.js')
  const { getBuiltinModels } = await load('@earendil-works/pi-ai/dist/providers/all.js')
  const claude = getBuiltinModels('anthropic')
  const names = iosCatalog('anthropic', claude)
  assert.deepEqual(names.map(m => m.id).sort(), claude.map(m => m.id).sort())
  assert(!names.some(m => /\(latest\)/i.test(m.name)))
  for (const family of ['opus', 'sonnet', 'haiku']) {
    const familyModels = names.filter(m => m.id.startsWith('claude-' + family + '-'))
    assert.equal(familyModels[0].id, 'claude-' + family + '-5-5')
    assert.equal(new Set(familyModels.map(m => m.name)).size, familyModels.length)
  }
  assert.equal(await iosDeviceStatus('anthropic', []), undefined)
  assert.equal(await iosDeviceStatus('anthropic', [fake(routes[0], '')]), true)
  assert.equal(await iosDeviceStatus('openai-codex', [fake(routes[1], '', 'exit 1')]), false)
  console.log('PASS Claude version labels, saved ids and device sign-in status')
  const provider = 'openai-codex'
  const catalog = new Map(getBuiltinModels(provider).map(model => [model.id, model]))
  const models = [...catalog.values()].map(({ id, name, contextWindow, maxTokens, input }) =>
    ({ id, name, contextWindow, maxTokens, input }))
  assert(models.some(model => model.id === 'gpt-6.3-astra'))
  const ctx = new Context()
  try {
    let adapter
    ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
    ctx.provide('llm', {
      registerConfigurableProviders() {},
      registerModelDiscovery() {},
      registerAdapter(ids, impl) { if (ids.includes(provider)) adapter = impl },
    })
    apply(ctx, Config({ providers: { [provider]: { models } } }))
    const snapshot = adapter.current()
    const profile = snapshot.profiles.get(provider)
    const select = (model, overrides = {}, key) => deviceLogin(
      { ...profile, ...overrides }, model, snapshot.models, key, undefined, () => catalog, adapter.config.auth.credentials, routes)
    for (const { id } of models) {
      const model = snapshot.models.getModel(provider, id)
      assert.equal((await select(model))?.provider, provider, id)
    }
    const model = snapshot.models.getModel(provider, 'gpt-6.3-astra')
    assert.equal((await select({ ...model, headers: {} }, { headers: {} }))?.provider, provider)
    assert.equal(await select(model, { headers: { custom: 'fixture' } }), undefined)
    assert.equal(await select(model, { apiKeyEnv: 'FIXTURE' }), undefined)
    assert.equal(await select(model, {}, 'fixture-key'), undefined)
    console.log('PASS saved Codex models use device login while explicit headers and credentials take priority')
  } finally {
    await ctx.fiber.dispose()
  }
}

try {
  await verifySavedCodex()
  for (const route of routes) {
    const { provider } = route
    const id = provider === 'anthropic' ? 'claude-sonnet-4-6' : 'gpt-6.3-astra'
    const config = { [provider]: { models: [{ id }] }, deploy: { displayName: 'Deploy' } }
    assert.deepEqual(iosProfiles(config, []), config)
    const profiles = iosProfiles(config, routes)
    assert.deepEqual(Object.keys(profiles), ['anthropic', 'openai-codex', 'deploy'])
    assert.deepEqual(profiles[provider], config[provider])
    assert.equal(profiles.deploy, config.deploy)
    const model = { provider, id, api: 'native', baseUrl: 'https://native.example' }
    const catalog = () => new Map([[id, model]])
    const select = (profile = {}, changes = {}, key, getAuth = async () => undefined, credentials) =>
      deviceLogin({ provider, ...profile }, { ...model, ...changes }, { getAuth }, key, undefined, catalog, credentials, routes)
    assert.equal(await select(), route)
    const stored = { list: async () => [{ providerId: provider, type: 'api_key' }] }
    assert.equal(await select({}, {}, undefined, () => assert.fail('unexpected auth lookup'), stored), undefined)
    assert.equal(await select({}, {}, undefined, undefined, { list: async () => [] }), route)
    assert.equal(await select({}, {}, 'fixture-key'), undefined)
    assert.equal(await select({ apiKeyEnv: 'FIXTURE' }), undefined)
    assert.equal(await select({ baseURL: 'https://other.example' }), undefined)
    assert.equal(await select({}, { baseUrl: 'https://other.example' }), undefined)
    assert.equal(await select({}, { headers: { custom: 'test' } }), undefined)
    assert.equal(await select({}, { id: 'custom' }), undefined)
    assert.equal(await select({}, {}, undefined, async () => ({ auth: {} })), undefined)
    await assert.rejects(select({}, {}, undefined, async () => { throw new Error('refresh failed') }), /refresh failed/)
    const options = {
      provider, model: id, system: 'test-only',
      messages: [
        { role: 'assistant', content: [{ type: 'reasoning', text: 'private-fixture' }, { type: 'text', text: 'prior' }] },
        { role: 'user', content: [{ type: 'text', text: 'new input $(exit 1)\nnext' }] },
      ],
    }
    const claude = provider === 'anthropic'
    const success = answer(route, 'ready')
    assert.deepEqual(await reply(success, options), textEvents('ready'))
    assert(!existsSync(read('directory').trim()))
    assert(!read('args').includes('new input'))
    assert(read('args').includes('--model\n' + id + '\n'))
    assert(!read('input').includes('private-fixture'))
    assert.deepEqual(JSON.parse(prompt(claude).split('\n')[1]), [
      { role: 'system', text: 'test-only' }, { role: 'assistant', text: 'prior' },
      { role: 'user', text: 'new input $(exit 1)\nnext' },
    ])
    if (claude) {
      assert(read('args').includes('--input-format\nstream-json\n--output-format\nstream-json\n'))
      assert(read('args').includes('--include-partial-messages\n'))
      const delta = text => ({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } })
      const finish = { type: 'result', subtype: 'success', is_error: false, result: 'ready' }
      assert.deepEqual(await reply(records(route, [delta('re'), delta('ad'), finish]), options),
        textEvents('re', 'ad', 'y'))
      await assert.rejects(reply(records(route, [delta('unexpected'), finish]), options), { code: 'INVALID_RESPONSE' })
      await assert.rejects(reply(records(route, [{ ...finish, is_error: true }]), options), { code: 'INVALID_RESPONSE' })
    } else {
      const partial = { type: 'item.completed', item: { type: 'agent_message', text: 'partial' } }
      await assert.rejects(reply(records(route, [partial]), options), { code: 'INVALID_RESPONSE' })
      await assert.rejects(reply(records(route, [partial, { type: 'turn.failed' }]), options), { code: 'INVALID_RESPONSE' })
    }
    await verifyTools(route, options)
    await verifyImage(route, options)
    await assert.rejects(reply(fake(route, 'exit 1', 'exit 1'), options), { code: 'MISSING_CREDENTIAL' })
    await assert.rejects(reply(fake(route, 'echo private-fixture >&2; exit 1'), options),
      e => e.code === 'UNKNOWN' && !String(e).includes('private-fixture'))
    await assert.rejects(reply(fake(route, 'echo private-fixture'), options),
      e => e.code === 'INVALID_RESPONSE' && !String(e).includes('private-fixture'))
    await assert.rejects(reply(success, { ...options, model: '--other' }), { code: 'UNKNOWN_MODEL' })
    await assert.rejects(reply(success, { ...options, messages: [{ content: [{ type: 'image' }] }] }),
      { code: 'UNSUPPORTED_CONTENT' })
    const controller = new AbortController()
    const pending = reply(fake(route, 'pwd -P > "$1/waiting"; exec sleep 20'), { ...options, signal: controller.signal })
    for (let i = 0; i < 200 && !existsSync(join(location, 'waiting')); i++) await delay(10)
    const waiting = read('waiting').trim()
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    assert(!existsSync(waiting))
    rmSync(join(location, 'waiting'))
    console.log('PASS', provider, 'text, images, tool schemas, private input, login fallback, errors, cancellation and cleanup')
  }
} finally {
  rmSync(location, { recursive: true, force: true })
}
