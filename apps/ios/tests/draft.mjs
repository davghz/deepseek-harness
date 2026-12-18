/** Exercise the packaged Lexical composer without a browser or a model provider. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import vm from 'node:vm'

const runtime = resolve(process.argv[2])
const require = createRequire(join(runtime, 'package.json'))
const source = readFileSync(join(runtime, 'node_modules/@deepseek-ai/dsh-client-ui-conversation/lib/client.js'), 'utf8')

// Return the real editor class from the pinned module before it initializes
// unrelated React views. This copy exists only inside the test VM.
const boundary = 'function guardOf(phase)'
assert.equal(source.split(boundary).length, 2)
let Editor
const loader = {
  load({ id, factory }) {
    assert.equal(id, '@deepseek-ai/dsh-client-ui-conversation')
    Editor = factory(name => {
      if (name === 'zod') return require(name)
      if (name === '@deepseek-ai/cordis') return { Service: class {} }
      return {}
    })
  }
}
vm.runInNewContext(source.replace(boundary, 'return DraftEditorRuntime;' + boundary), {
  window: { __ModuleLoader__: loader }, performance, queueMicrotask, setTimeout, clearTimeout
})

const editor = new Editor({
  onUpdate() { editor.refreshProjection() },
  quoteLabels: () => ({ remove: '' }),
  lexicon: () => new Map(),
  resolveLexicon: () => undefined
})
const dispose = editor.register()
function checkText(text) {
  assert.equal(editor.projection.clipboardText, text)
  assert.equal(editor.projection.detectText, text)
  assert.equal(editor.projection.caret, text.length)
}

const lines = ('🧭 עברית\u200b **test** <em>'.padEnd(34) + '\n\n').repeat(4500)
const large = lines + '🧭'.repeat(2040)
assert.equal(large.length, 166080)
try {
  for (const [text, paragraphs] of [
    ['\nstart\n\nend\n', 5],
    ['a\n'.repeat(511), 512],
    ['\n'.repeat(512), 1],
    [large, 1]
  ]) {
    editor.setDraft(text)
    checkText(text)
    const blocks = editor.editor.getEditorState().toJSON().root.children
    assert.equal(blocks.length, paragraphs)
    if (paragraphs === 1) {
      assert.equal(blocks[0].children.length, 1)
      assert.equal(blocks[0].children[0].text, text)
    }
    editor.paste('追加')
    checkText(text + '追加')
    editor.appendDraft('after\n\n')
    checkText(text + '追加\nafter\n\n')
  }
} finally {
  dispose()
}
console.log('PASS draft hydration at 512/513 lines and 166080 UTF-16 units, caret, paste and append')
