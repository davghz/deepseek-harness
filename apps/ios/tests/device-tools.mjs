/** Billable iPhone smoke test. Request a fixture tool through each signed-in CLI without executing it. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = name => import(pathToFileURL(join(dirname(process.execPath), 'node_modules', name, 'lib/index.js')))
const { Context } = await load('@deepseek-ai/cordis')
const { createLaunchEnvironmentSnapshot } = await load('@deepseek-ai/dsh-launch-environment')
const { apply } = await load('@deepseek-ai/dsh-llm-pi-ai')
const ctx = new Context()
const adapters = new Map()
ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
ctx.provide('llm', {
  registerConfigurableProviders() {},
  registerModelDiscovery() {},
  registerAdapter(providers, adapter) {
    for (const provider of providers) adapters.set(provider, adapter)
  },
})
apply(ctx, { providers: { get: () => ({}) } })

const tool = {
  name: 'dsh_fixture',
  description: 'Record one test value.',
  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
}
const withImage = process.argv.includes('--image')
const value = withImage ? 'red' : 'DSH_READY'
const instruction = withImage ? 'the solid color of the attached image in lowercase English' : 'the exact string DSH_READY'
const content = [{ type: 'text', text: 'Request dsh_fixture exactly once, with value set to ' + instruction + '. Leave reply empty.' }]
let reads = 0
if (withImage) {
  // A solid 64×64 RGB test square. Only this in-memory fixture goes to the provider.
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC', 'base64')
  const attachmentId = 'sha256:' + createHash('sha256').update(data).digest('hex')
  const image = { mediaType: 'image/png', width: 64, height: 64, bytes: data.length }
  content.unshift({ type: 'image', attachment: { ...image, attachmentId } })
  ctx.provide('attachments', {
    imageHostPath() { return undefined },
    async readImageRequest(attachment) {
      reads++
      return { ...image, attachment, data, variantId: attachmentId, depth: 'uchar', space: 'srgb', hasAlpha: false }
    },
  })
}

for (const [provider, model] of [['anthropic', 'claude-sonnet-4-6'], ['openai-codex', 'gpt-6.3-astra']]) {
  const adapter = adapters.get(provider)
  assert(adapter, provider + ' needs its installed CLI')
  const signal = AbortSignal.timeout(210000)
  const events = []
  const before = reads
  try {
    for await (const event of adapter.stream({ provider, model, tools: [tool], messages: [{ role: 'user', content }], signal })) {
      events.push(event)
    }
    const blocks = events.filter(event => event.type === 'block-end')
    assert.equal(blocks.length, 1)
    const call = blocks[0].block
    assert.equal(call.type, 'tool-call')
    assert.equal(call.name, tool.name)
    assert(call.id)
    assert.deepEqual(JSON.parse(call.arguments), { value })
    assert.equal(events.at(-1)?.reason?.kind, 'tool-calls')
    if (withImage) assert(reads > before)
  } catch {
    // Errors and assertion diagnostics can include raw provider content.
    throw new Error(provider + (signal.aborted ? ' fixture timed out' : ' did not request the expected fixture tool'))
  }
  console.log('PASS', provider, model, withImage ? 'image and tool request' : 'tool request')
}
