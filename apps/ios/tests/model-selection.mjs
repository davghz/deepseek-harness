/** Exercise model selection and first-use workspace resolution in the assembled iPhone runtime. */
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const entry = name => pathToFileURL(resolve(process.argv[2], 'node_modules/@deepseek-ai', name, 'lib/index.js')).href
const { AgentDefaultModelConfig } = await import(entry('dsh-agent-default-model'))
const { AgentModel, modelSelectionProjectionDefinition: projection } = await import(entry('dsh-agent'))

const retired = Object.freeze({ provider: 'ios-claude', model: 'claude-code' })
const native = { provider: 'anthropic', model: 'claude-sonnet-4-6' }
const other = { provider: 'openai-codex', model: 'gpt-6.3-astra', reasoningEffort: 'high' }
const selected = (state, data) => projection.apply(state, { type: 'model/selection', data })
const requested = (state, config) => projection.apply(state, { type: 'request/header', data: { header: { config } } })

function checkSession(state, lastUsed, next) {
  const agent = new AgentModel(() => state, { append: () => assert.fail('unexpected Session write') }, {})
  assert.deepEqual(agent.recordedSelection(), next)
  assert.deepEqual(agent.current(), next)
  assert.deepEqual(projection.wire.view(state), { lastUsed, next })
}

function checkSelection(saved, expected = saved) {
  const config = {
    provider: { get: () => saved.provider },
    model: { get: () => saved.model },
    reasoningEffort: { get: () => saved.reasoningEffort },
  }
  assert.deepEqual(AgentDefaultModelConfig.prototype.currentSelection.call({ config }), expected)
  checkSession(selected(projection.init(), saved), null, expected)
  checkSession(requested(projection.init(), saved), saved, expected)
}

checkSelection(retired, native)
checkSelection(native)
checkSelection(other)
checkSelection({ ...retired, provider: 'custom' })
checkSelection({ ...retired, model: 'custom' })

// An unrelated request cannot consume a pending selection. The matching native request can.
const pending = selected(projection.init(), retired)
const intervening = requested(pending, other)
checkSession(intervening, other, native)
const completed = requested(intervening, native)
assert.equal(completed.pending, null)
checkSession(requested(completed, other), other, other)
console.log('PASS iPhone default, pending and recorded model selection, history and exact route matching')

// Expose the private resolver for this import only, without changing the packaged files.
const workspace = entry('dsh-api-workspace-controller')
const hook = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context)
    if (url !== workspace) return loaded
    return { ...loaded, source: loaded.source + '\nexport { defaultWorkspaceDirectory }' }
  },
})
try {
  const { defaultWorkspaceDirectory } = await import(workspace)
  const ios = { platform: 'ios', home: '/mock', run: () => assert.fail('unexpected native command') }
  const signal = new AbortController().signal
  assert.equal(await defaultWorkspaceDirectory(undefined, signal, ios), '/mock/Workspace')
  assert.equal(await defaultWorkspaceDirectory('/mock/Documents', signal, ios), '/mock/Documents/deepseek-harness/default-workspace')
  await assert.rejects(defaultWorkspaceDirectory(undefined, AbortSignal.abort(), ios), { name: 'AbortError' })
  console.log('PASS iPhone workspace default, explicit override and cancellation')
} finally {
  hook.deregister()
}
