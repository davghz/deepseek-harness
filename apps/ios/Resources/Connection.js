// Report readiness without sending page text, URLs or socket data to UIKit.
(() => {
  const sockets = new Set()
  let previous = ''
  let mounted = false
  let picker = false
  const observer = new MutationObserver(report)

  function report() {
    const root = document.getElementById('root')
    if (!mounted && globalThis.__DSH_BOOT__ && globalThis.__DSH_BOOT_READY__ &&
        root?.childElementCount && root.innerText.trim()) {
      mounted = true
    }
    const connected = sockets.size > 0
    // The first content can be the onboarding notice. The picker mounts later.
    if (!picker && root?.querySelector('button[data-ios-workspace]')) picker = true
    if (mounted && (picker || root?.querySelector('[role="textbox"][contenteditable="true"]'))) {
      observer.disconnect()
    }
    const state = [mounted, connected, picker]
    if (state.join() === previous) return
    previous = state.join()
    window.webkit.messageHandlers.dshConnection.postMessage(state)
  }

  window.WebSocket = new Proxy(window.WebSocket, {
    construct(target, args, ctor) {
      const socket = Reflect.construct(target, args, ctor)
      if (new URL(socket.url).host === location.host) {
        socket.addEventListener('open', () => { sockets.add(socket); report() })
        socket.addEventListener('close', () => { sockets.delete(socket); report() })
      }
      return socket
    },
  })
  observer.observe(document, { subtree: true, childList: true, characterData: true })
  document.addEventListener('DOMContentLoaded', report, { once: true })
  window.addEventListener('pageshow', report)
})()
