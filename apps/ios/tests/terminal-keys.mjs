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
const jsx = (type, props) => ({ type, ...props })
const runtime = { jsx, jsxs: jsx, Fragment: 'fragment' }
const writes = []
const model = { write(data, typed) { writes.push([data, typed]) } }
let focuses = 0
const xterm = { focus() { focuses++ }, modes: { applicationCursorKeysMode: false }, options: { disableStdin: false } }
const terminal = { current: xterm }
const state = { phase: 'connected', writable: true, info: { state: 'running' } }
const current = { current: { state, visible: true } }
const screen = {}
function keys() {
  const tree = render(screen, runtime, terminal, current, model, 'Terminal')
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
click('Esc', false)
click('Esc', true, false)
xterm.options.disableStdin = true
click('Esc')
xterm.options.disableStdin = false
for (const [object, field, value] of [[state, 'writable', false], [state, 'phase', 'disconnected'],
  [state.info, 'state', 'exited'], [current.current, 'visible', false]]) {
  const old = object[field]
  object[field] = value
  assert.equal(keys(), false)
  click('Esc')
  object[field] = old
}
terminal.current = undefined
click('Esc')
assert.equal(focuses, expected.length)
assert.equal(writes.length, expected.length)
console.log('PASS touch keys, application cursor mode, input ownership and keyboard focus')
