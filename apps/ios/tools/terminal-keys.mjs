/** Compact touch keys for the iPhone terminal. The emulator owns cursor-key mode. */
const terminal = 'dsh-client-ui-sidebar-terminal/lib/client.terminal.js'

// Inject this function into the client factory. React removes the keys with
// the screen and keeps xterm's ResizeObserver on the remaining flex space.
function withTerminalKeys(screen, runtime, terminalRef, current, model, label) {
  function writable() {
    const { visible, state } = current.current
    return visible && state.writable && state.phase === 'connected' && state.info?.state === 'running'
  }
  function activeTerminal(event) {
    const xterm = terminalRef.current
    if (event.isTrusted && event.currentTarget.isConnected && writable() && xterm && !xterm.options.disableStdin) return xterm
  }
  // A native, uncontrolled text field supports the iOS keyboard's dictation.
  // Only the field holds the draft. Removing the row or switching terminals clears it.
  function singleLine(text) {
    return typeof text === 'string' && !/[\p{Cc}\u2028\u2029]/u.test(text)
  }
  const chinese = label === '终端'
  const prompt = chinese ? '输入或听写' : 'Type or dictate'
  const entry = runtime.jsxs('div', {
    'data-ios-terminal-entry': '',
    children: [
      runtime.jsx('input', {
        type: 'text', placeholder: prompt, 'aria-label': prompt, autoCapitalize: 'none',
        autoCorrect: 'off', autoComplete: 'off', spellCheck: false,
        onKeyDown(event) {
          event.stopPropagation()
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
        },
        onCompositionStart(event) { event.currentTarget.dataset.composing = 'true' },
        onCompositionEnd(event) { delete event.currentTarget.dataset.composing },
        onBeforeInput(event) {
          if (event.data != null && !singleLine(event.data)) event.preventDefault()
        },
        // WebKit strips newlines from text inputs. Check before it can flatten a paste.
        onPaste(event) {
          event.stopPropagation()
          if (!singleLine(event.clipboardData?.getData('text/plain'))) event.preventDefault()
        },
        onDrop(event) { event.preventDefault() },
        onInput(event) {
          if (!event.isTrusted || !singleLine(event.currentTarget.value)) event.currentTarget.value = ''
        }
      }),
      runtime.jsx('button', {
        type: 'button', children: chinese ? '插入' : 'Insert',
        onMouseDown(event) { event.preventDefault() },
        onClick(event) {
          const xterm = activeTerminal(event)
          const input = event.currentTarget.previousElementSibling
          if (!xterm || !input?.isConnected || input.dataset.composing || !input.value || !singleLine(input.value)) return
          const text = input.value
          input.value = ''
          xterm.focus()
          model.write(text, true)
        }
      })
    ]
  }, current.current.state.info?.id)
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
        const xterm = activeTerminal(event)
        if (!xterm) return
        const cursor = /^[ABCDFH]$/.test(code)
        const prefix = xterm.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b['
        const bytes = cursor ? prefix + code : code
        xterm.focus()
        model.write(bytes, true)
      }
    }, title)).concat(entry)
  })
  return runtime.jsxs(runtime.Fragment, { children: [screen, row] })
}

const styles = `
[data-sidebar-terminal]{min-width:0}
[data-ios-terminal-keys]{display:none}
@media (pointer:coarse) and (max-width:1024px){
  [data-ios-terminal-keys]{display:flex;flex:none;box-sizing:border-box;min-width:0;width:100%;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;gap:4px;padding:4px 6px;background:var(--dsw-alias-bg-base)}
  [data-ios-terminal-keys] button{-webkit-appearance:none;-webkit-user-select:none;touch-action:manipulation;flex:1 0 auto;min-width:44px;height:44px;padding:0 6px;font:500 14px -apple-system,sans-serif;background:var(--dsw-alias-bg-module-platform);border:none;color:inherit;border-radius:8px}
  [data-ios-terminal-keys] button:active{background:var(--dsw-alias-interactive-bg-hover)}
  [data-ios-terminal-entry]{display:flex;flex:none;gap:4px}
  [data-ios-terminal-entry] input{box-sizing:border-box;width:min(55vw,230px);height:44px;min-width:0;padding:0 10px;border-radius:8px;border:1px solid currentColor;color:inherit;background:var(--dsw-alias-bg-module-platform);font:16px -apple-system,sans-serif}
  [data-ios-terminal-entry] input::placeholder{color:var(--dsw-alias-label-secondary);opacity:1}
}
@media (pointer:coarse) and (max-width:430px){
  [data-ios-terminal-keys]>button:nth-child(-n+7){flex-basis:calc((100% - 24px) / 7)}
}
@media (pointer:coarse) and (max-width:343px){
  [data-ios-terminal-keys]{gap:2px;padding-inline:0}
  [data-ios-terminal-keys]>button:nth-child(-n+7){flex-basis:calc((100% - 12px) / 7)}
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
