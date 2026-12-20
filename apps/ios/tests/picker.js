// Poll from picker.m across asynchronous navigation, model discovery and React renders.
(() => {
  const one = selector => document.querySelector(selector)
  function reachable(element) {
    if (!element || element.disabled) return false
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.top < 0 || rect.bottom > innerHeight
        || rect.left < 0 || rect.right > innerWidth) return false
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }

  const welcome = Array.from(document.querySelectorAll('button')).find(button => button.innerText.trim() === 'Continue')
  if (reachable(welcome)) {
    welcome.click()
    return 'onboarding'
  }
  const button = one('button[style*="--dsh-model-anchor"]')
  if (!button || !one('[data-composer-input]')) return 'workspace'
  const menu = one('[data-model-menu]')
  const sonnet = '[data-provider-id="anthropic"][data-model-id="claude-sonnet-4-6"]'
  if (!menu) {
    if (!reachable(button) || !button.innerText.trim()) return 'model name'
    if (!button.querySelector(sonnet)) return 'legacy selection'
    if (window.dshTestSelected) {
      // Only the disposable document changes. Do not write a theme preference.
      document.body.toggleAttribute('data-ds-dark-theme', false)
      one('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor
      // An offscreen WKWebView suspends CSS transitions and animation frames.
      // Finish the real drawer transitions and notify the page of the final layout.
      if (document.hidden) {
        new MutationObserver(() => {
          const mask = one('[data-sidebar-mask]')
          if (!mask) return
          for (const node of [mask, mask.nextElementSibling]) {
            for (const transition of node.getAnimations()) {
              if (transition instanceof CSSTransition) transition.finish()
            }
          }
          mask.dispatchEvent(new Event('transitionend', { bubbles: true }))
        }).observe(document.body, {
          subtree: true, attributeFilter: ['data-sidebar-collapsed', 'data-ds-dark-theme'],
        })
      }
      return 'light edges'
    }
    button.click()
    return 'opening menu'
  }
  const model = menu.querySelector('button[role="menuitem"]')
  if (model) {
    if (!reachable(model)) return 'model submenu bounds'
    model.click()
    return 'opening list'
  }
  const row = menu.querySelector(sonnet)?.closest('button')
  if (!row) return 'model list'
  const claude = Array.from(menu.querySelectorAll('[data-provider-id="anthropic"][data-model-id]'))
  if (claude.some(item => /\(latest\)/i.test(item.closest('button').innerText))) return 'stale Claude alias'
  for (const family of ['opus', 'sonnet']) {
    const first = claude.find(item => item.dataset.modelId.startsWith('claude-' + family + '-'))
    if (!first || !first.closest('button').innerText.includes('5.5')) return family + ' version order'
  }
  row.scrollIntoView({ block: 'center' })
  if (!reachable(row)) return 'model row bounds'
  window.dshTestSelected = true
  row.click()
  return 'selecting model'
})()
