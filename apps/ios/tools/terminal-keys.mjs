/** Compact touch keys for the iPhone terminal. The emulator owns cursor-key mode. */
const terminal = 'dsh-client-ui-sidebar-terminal/lib/client.terminal.js'

// Inject this function into the client factory. React removes the keys with
// the screen and keeps xterm's ResizeObserver on the remaining flex space.
function withTerminalKeys(screen, runtime, terminalRef, current, model, label) {
  function writable() {
    const { visible, state } = current.current
    return visible && state.writable && state.phase === 'connected' && state.info?.state === 'running'
  }
  const keys = [
    ['Esc', '\x1b'], ['Tab', '\t'], ['⌃C', '\x03', 'Control+C'],
    ['←', 'D', 'ArrowLeft'], ['↑', 'A', 'ArrowUp'], ['↓', 'B', 'ArrowDown'], ['→', 'C', 'ArrowRight'],
    ['⌃D', '\x04', 'Control+D'], ['⇧Tab', '\x1b[Z', 'Shift+Tab'],
    ['Home', 'H'], ['End', 'F'], ['PgUp', '\x1b[5~'], ['PgDn', '\x1b[6~']
  ]
  const row = writable() && runtime.jsx('div', {
    'data-ios-terminal-keys': '', dir: 'ltr', role: 'group', 'aria-label': label,
    children: keys.map(([title, code, name]) => runtime.jsx('button', {
      type: 'button', 'aria-label': name ?? title, children: title,
      onMouseDown(event) { event.preventDefault() },
      onClick(event) {
        const xterm = terminalRef.current
        if (!event.isTrusted || !event.currentTarget.isConnected || !writable() || !xterm || xterm.options.disableStdin) return
        const cursor = /^[ABCDFH]$/.test(code)
        const bytes = cursor ? (xterm.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + code : code
        xterm.focus()
        model.write(bytes, true)
      }
    }, title))
  })
  return runtime.jsxs(runtime.Fragment, { children: [screen, row] })
}

const styles = `
[data-sidebar-terminal]{min-width:0}
[data-ios-terminal-keys]{display:none}
@media (pointer:coarse) and (max-width:1024px){
  [data-ios-terminal-keys]{display:flex;flex:none;box-sizing:border-box;min-width:0;width:100%;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;gap:4px;padding:4px 6px;background:var(--dsw-alias-bg-base)}
  [data-ios-terminal-keys] button{-webkit-appearance:none;-webkit-user-select:none;touch-action:manipulation;flex:1 0 auto;min-width:44px;height:44px;padding:0 6px;font:500 14px -apple-system,sans-serif;background:var(--dsw-alias-bg-l2);border:none;color:inherit;border-radius:8px}
  [data-ios-terminal-keys] button:active{background:var(--dsw-alias-interactive-bg-hover)}
}`

/** Add the shortcuts inside the terminal's own isolated stylesheet and React tree. */
export function patchTerminalKeys(_root, _modules, rewrite, replace) {
  rewrite(terminal, source => {
    const css = '"src/client/terminal.module.css":{text:context=>`'
    const component = 'function TerminalScreen({state,model,visible,label,theme})'
    const screen = '(0,react_jsx_runtime.jsx)(`div`,{className:terminal_module_css_default.screen,ref:element})'
    source = replace(source, css, css + styles)
    source = replace(source, component, withTerminalKeys.toString() + '\n' + component)
    return replace(source, 'return' + screen, 'return withTerminalKeys(' + screen + ',react_jsx_runtime,terminal,current,model,label)')
  })
}
