/** Exercise the staged Settings store with no device, credentials or network. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

const read = file => readFileSync(join(process.argv[2], 'node_modules/@deepseek-ai', file), 'utf8')
assert.match(read('dsh-llm/lib/typert.host.js'), /'llm\/listConfigurableProviders': \{\s*implementation: 'iosRemoteProviders'/)
const host = read('dsh-llm/lib/index.js')
const remote = host.slice(host.indexOf('async iosRemoteProviders()'), host.indexOf('listConfigurableProviders() {'))
const providers = ['anthropic', 'openai-codex', 'deploy', 'openuncensored', 'inactive']
const directory = await runInNewContext('({' + remote + '}).iosRemoteProviders').call({
  listConfigurableProviders: () => providers.map(provider => ({
    provider, displayName: provider, settingsNs: 'llm-pi-ai', settingsPath: ['providers', provider],
    nativeAuth: { env: [] },
  })),
  adapters: new Map(providers.map(provider => [provider, { adapter: {
    iosSettingsStatus(id) {
      assert(['anthropic', 'openai-codex'].includes(id))
      return id === 'anthropic'
    },
  } }])),
})

const client = read('dsh-client-ui-settings-models/lib/client.js')
const store = client.slice(client.indexOf('function joinProviderDirectory('), client.indexOf('function onboardingReadiness('))
const { ModelsSettingsStore, iosSettingsSummary, providerUsable } = runInNewContext(
  store + ';({ModelsSettingsStore,iosSettingsSummary,providerUsable})', {
    PI_AI_ADAPTER_NS: 'llm-pi-ai',
    adapterNsOf: ns => ns.ns,
    _deepseek_ai_dsh_client_store: { createSnapshotStore: state => ({ update: fn => fn(state), getSnapshot: () => state }) },
    react_jsx_runtime: { jsx: (_, props) => props.children },
    ModelsSection_module_css_default: {},
  })
const ok = value => async () => ({ ok: true, value })
const remoteApi = {
  llm: { listProviders: ok(providers.slice(0, -1).map(id => ({ id }))), listConfigurableProviders: ok(directory) },
  credentials: { describe: ok({ DEPLOY_API_KEY: { configured: true } }) },
  models: { catalog: ok({ groups: [
    { id: 'anthropic', models: [{ id: 'claude-opus-4', name: 'Claude Opus 4' }, { id: 'claude-opus-5', name: 'Claude Opus 5' }] },
    { id: 'openai-codex', models: [{ id: 'gpt-6', name: 'GPT-6' }] },
    { id: 'deploy', models: [{ id: 'a' }, { id: 'b' }] },
  ] }) },
}
const user = { providers: { 'openai-codex': {}, deploy: { apiKeyEnv: 'DEPLOY_API_KEY' }, openuncensored: { models: [{ id: 'x' }] } } }
const getPath = (base, path) => path.reduce((node, segment) => node?.[segment], base)
const controller = new ModelsSettingsStore({ remote: remoteApi }, {
  getPath, hasPath: (base, path) => getPath(base, path) !== undefined,
}, {
  ensure() {},
  getSnapshot: () => ({ view: { writable: true, namespaces: [{ ns: 'llm-pi-ai', value: user, user, base: {} }] } }),
})
await controller.load()
const rows = controller.store.getSnapshot().rows.filter(row => row.configured)
assert.deepEqual(Array.from(rows, row => row.entry.displayName), ['Anthropic (Claude)', 'OpenAI Codex', 'Deploy', 'OpenUncensored'])
const [claude, codex, deploy, custom] = rows
assert(!claude.removable && codex.removable)
assert(providerUsable(claude) && !providerUsable(codex))
const strings = { accountSignedIn: 'Signed in', iosSignedOut: 'Signed out' }
const summary = row => iosSettingsSummary(row, key => strings[key] ?? key)
assert.match(summary(claude), /models \(2\).*Claude Opus 5.*iOS · Signed in/)
assert.match(summary(codex), /model \(1\).*GPT-6.*iOS · Signed out/)
assert.match(summary(deploy), /models \(2\).*credentialConfigured/)
assert.equal(summary(custom), 'model (1)')
assert.doesNotMatch(summary({ ...claude, apiKeyEnv: 'OVERRIDE' }), /iOS/)
console.log('iOS Models settings directory, auth precedence and counts passed')
