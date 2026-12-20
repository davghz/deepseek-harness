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

// Carry the moving sidebar and the shade behind it through the native safe
// areas. Only a fraction of the viewport and normalized colors cross the bridge.
;(() => {
  let previous
  let column
  let nextFrame
  const sizes = new ResizeObserver(update)
  const viewport = window.visualViewport

  function color(value) {
    const rgb = /^rgba?\(([^)]+)\)$/.exec(value)
    if (!rgb) return null
    const [r, g, b, a = 1] = rgb[1].split(',').map(Number)
    return [r / 255, g / 255, b / 255, a]
  }

  function update() {
    const mask = document.querySelector('[data-sidebar-mask]')
    const sidebar = mask?.nextElementSibling ??
      document.querySelector('[data-rightbar-col]')?.previousElementSibling?.previousElementSibling
    if (sidebar !== column) {
      sizes.disconnect()
      column = sidebar
      if (column) sizes.observe(column)
    }
    let bands = []
    if (column?.querySelector('[data-sidebar-toggle]') && innerWidth) {
      const right = column.getBoundingClientRect().right - (viewport?.offsetLeft ?? 0)
      const fraction = Math.max(0, Math.min(1, right / (viewport?.width || innerWidth)))
      const fill = color(getComputedStyle(column).backgroundColor)
      const shade = mask && getComputedStyle(mask)
      const tint = shade && color(shade.backgroundColor)
      if (fraction && fill?.[3] === 1) {
        bands = [fraction, ...fill.slice(0, 3), ...(tint ?? [0, 0, 0, 0])]
        // WebKit composites the mask with 8-bit alpha.
        if (shade) bands[7] = Math.round(bands[7] * Number(shade.opacity) * 255) / 255
      }
    }
    const key = bands.join()
    if (key === previous) return
    previous = key
    window.webkit.messageHandlers.dshConnection.postMessage({ bands })
  }

  // ResizeObserver handles layout changes but not CSS transforms.
  function tick() {
    nextFrame = undefined
    update()
    if (column?.getAnimations().some(animation => animation.playState === 'running')) slide()
  }
  function slide() {
    if (nextFrame === undefined) nextFrame = requestAnimationFrame(tick)
  }
  // The app frame may mount well after pageshow, with attributes already set.
  const mount = new MutationObserver(() => {
    if (!document.querySelector('[data-sidebar-toggle]')) return
    mount.disconnect()
    slide()
  })
  mount.observe(document, { subtree: true, childList: true })
  new MutationObserver(slide).observe(document, {
    subtree: true, attributes: true,
    attributeFilter: ['data-sidebar-collapsed', 'data-sidebar-drawer', 'data-ds-dark-theme']
  })
  document.addEventListener('transitionend', event => {
    if (event.target === column || event.target.matches?.('[data-sidebar-mask]')) update()
  })
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(slide).observe(document.body, { attributeFilter: ['style'] })
  }, { once: true })
  viewport?.addEventListener('resize', slide)
  viewport?.addEventListener('scroll', slide)
  window.addEventListener('resize', slide)
  window.addEventListener('pageshow', slide)
})()
