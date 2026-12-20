/** Exercise the keyboard code shipped in the iPhone terminal bundle. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

const path = 'node_modules/@deepseek-ai/dsh-client-ui-sidebar-terminal/lib/client.terminal.js'
const source = readFileSync(join(process.argv[2], path), 'utf8')
const start = source.indexOf('function withTerminalKeys(')
const end = source.indexOf('\nfunction TerminalScreen(', start)
assert(start > 0 && end > start)
assert(source.includes('return withTerminalKeys('))
assert(source.includes('@media (pointer:coarse) and (max-width:1024px)'))
assert.match(source, /\[data-ios-terminal-keys\]\{[^}]*min-width:0;[^}]*overflow-x:auto;/)
const render = vm.runInNewContext('(' + source.slice(start, end) + ')')
const jsx = (type, props, key) => ({ type, ...props, key })
const runtime = { jsx, jsxs: jsx, Fragment: 'fragment' }
const writes = []
const model = { write(data, typed) { writes.push([data, typed]) } }
let focuses = 0
const xterm = { focus() { focuses++ }, modes: { applicationCursorKeysMode: false }, options: { disableStdin: false } }
const terminal = { current: xterm }
const state = { phase: 'connected', writable: true, info: { state: 'running', id: 'a' } }
const current = { current: { state, visible: true } }
const screen = {}
function keys(label = 'Terminal') {
  const tree = render(screen, runtime, terminal, current, model, label)
  assert.equal(tree.children[0], screen)
  return tree.children[1]
}
const buttons = keys().children
const click = (key, trusted = true, connected = true) => {
  const button = buttons.find(button => button['aria-label'] === key)
  assert.equal(button.type, 'button')
  button.onClick({ isTrusted: trusted, currentTarget: { isConnected: connected } })
}

for (const name of ['Esc', 'Tab', 'Control+C', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) click(name)
xterm.modes.applicationCursorKeysMode = true
for (const name of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Control+D', 'Shift+Tab', 'PgUp', 'PgDn']) click(name)
const expected = ['\x1b', '\t', '\x03', '\x1b[A', '\x1b[B', '\x1b[D', '\x1b[C',
  '\x1bOA', '\x1bOB', '\x1bOD', '\x1bOC', '\x1bOH', '\x1bOF', '\x04', '\x1b[Z', '\x1b[5~', '\x1b[6~']
assert.deepEqual(writes, expected.map(bytes => [bytes, true]))
assert.equal(buttons.filter(item => item.type === 'button').length, 13)
const entry = buttons.at(-1)
const [field, insert] = entry.children
assert.equal(field.type, 'text')
assert.equal(field.placeholder, 'Type or dictate')
assert.equal(insert.type, 'button')
assert.equal(insert.children, 'Insert')
const [zhField, zhInsert] = keys('终端').children.at(-1).children
assert.equal(zhField.placeholder, '输入或听写')
assert.equal(zhInsert.children, '插入')
state.info.id = 'b'
assert.notEqual(keys().children.at(-1).key, entry.key)
state.info.id = 'a'

const input = { isConnected: true, value: ' 你好 👋 ', dataset: {} }
function tapInsert(isTrusted = true, isConnected = true) {
  insert.onClick({ isTrusted, currentTarget: { isConnected, previousElementSibling: input } })
}
function prevented(handler, event) {
  let blocked = false
  handler({ ...event, preventDefault() { blocked = true }, stopPropagation() {} })
  return blocked
}
field.onInput({ currentTarget: input, isTrusted: true })
assert(prevented(field.onKeyDown, { key: 'Enter', nativeEvent: {} }))
assert(!prevented(field.onKeyDown, { key: 'Enter', nativeEvent: { isComposing: true } }))
field.onCompositionStart({ currentTarget: input })
tapInsert()
field.onCompositionEnd({ currentTarget: input })
tapInsert(false)
tapInsert(true, false)
assert.equal(writes.length, expected.length)
assert.equal(input.value, ' 你好 👋 ')
tapInsert()
expected.push(' 你好 👋 ')
assert.equal(input.value, '')
tapInsert()
assert.deepEqual(writes, expected.map(bytes => [bytes, true]))
const paste = text => prevented(field.onPaste, { clipboardData: { getData: type => type === 'text/plain' ? text : '' } })
assert(!paste('git status'))
assert(prevented(field.onDrop, {}))
for (const text of ['one\ntwo', 'one\rtwo', 'tab\t', '\x1b[A', '\x7f', '\x9b', '\u2028', '\u2029']) {
  assert(paste(text))
  assert(prevented(field.onBeforeInput, { data: text }))
  input.value = text
  tapInsert()
  field.onInput({ currentTarget: input, isTrusted: true })
  assert.equal(input.value, '')
}
input.value = 'synthetic'
field.onInput({ currentTarget: input, isTrusted: false })
assert.equal(input.value, '')
input.value = 'blocked'
click('Esc', false)
click('Esc', true, false)
xterm.options.disableStdin = true
click('Esc')
tapInsert()
xterm.options.disableStdin = false
for (const [object, field, value] of [[state, 'writable', false], [state, 'phase', 'disconnected'],
  [state.info, 'state', 'exited'], [current.current, 'visible', false]]) {
  const old = object[field]
  object[field] = value
  assert.equal(keys(), false)
  click('Esc')
  tapInsert()
  object[field] = old
}
terminal.current = undefined
click('Esc')
tapInsert()
assert.equal(input.value, 'blocked')
assert.equal(focuses, expected.length)
assert.deepEqual(writes, expected.map(bytes => [bytes, true]))
console.log('PASS touch keys, application cursor mode, explicit single-line insertion, input ownership and keyboard focus')
