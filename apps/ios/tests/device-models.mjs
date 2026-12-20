/** Keyless checks for the built-in providers in the assembled iPhone runtime. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const plugin = resolve(process.argv[2], 'node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/device-models.mjs')
const { deviceLogin, deviceReply, iosProfiles, routes } = await import(pathToFileURL(plugin))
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

async function reply(adapter, options) {
  const events = []
  for await (const chunk of deviceReply(adapter, options)) events.push(chunk)
  return events
}

const replies = {
  'anthropic': '{"type":"result","subtype":"success","is_error":false,"result":"ready"}',
  'openai-codex': [
    '{"type":"item.completed","item":{"type":"reasoning","text":"private-fixture"}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"ready"}}',
    '{"type":"turn.completed"}',
  ].join('\n'),
}
try {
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
    const select = (profile = {}, changes = {}, key, getAuth = async () => undefined) =>
      deviceLogin({ provider, ...profile }, { ...model, ...changes }, { getAuth }, key, undefined, catalog, routes)
    assert.equal(await select(), route)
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
    const success = fake(route, [
      'set -e', 'test -z "$DSH_TEST_API_KEY"', 'test "$HOME" = /var/mobile',
      'pwd -P > "$1/directory"', 'cat > "$1/input"', 'printf "%s\\n" "$@" > "$1/args"',
      "printf '%s' '" + replies[provider] + "'",
    ].join('\n'), 'test "$HOME" = /var/mobile || exit 1; echo \'{"loggedIn":true}\'')
    assert.deepEqual(await reply(success, options), [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: 'ready' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'ready' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    const read = file => readFileSync(join(location, file), 'utf8')
    assert(!existsSync(read('directory').trim()))
    assert(!read('args').includes('new input'))
    assert(read('args').includes('--model\n' + id + '\n'))
    assert(!read('input').includes('private-fixture'))
    assert.deepEqual(JSON.parse(read('input').split('\n')[1]), [
      { role: 'system', text: 'test-only' }, { role: 'assistant', text: 'prior' },
      { role: 'user', text: 'new input $(exit 1)\nnext' },
    ])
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
    console.log('PASS', provider, 'text, private input, login fallback, errors, cancellation and cleanup')
  }
  assert.throws(() => routes[0].answer('{"type":"result","is_error":true,"result":"private-fixture"}'),
    { code: 'INVALID_RESPONSE' })
  assert.throws(() => routes[1].answer('{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}'),
    { code: 'INVALID_RESPONSE' })
} finally {
  rmSync(location, { recursive: true, force: true })
}
