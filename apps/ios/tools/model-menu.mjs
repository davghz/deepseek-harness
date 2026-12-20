/** Keep the composer model name and the portaled picker visible on WebKit 15. */
import assert from 'node:assert/strict'

export function patchModelMenu(rewrite, replace, compact) {
  // Restore the same space for the model name as the narrow container rules.
  rewrite('dsh-client-ui-conversation/lib/client.js', src => compact(src,
    /@container \(width<=560px\)\{(\.[\w-]+_tools,\.[\w-]+_modes,\.[\w-]+_trailing\{gap:8px\})\}/, 560))
  rewrite('dsh-client-ui-permission-presets/lib/client.js', src => compact(src,
    /@container \(width<=460px\)\{(\.[\w-]+_triggerIcon~\.[\w-]+_triggerLabel\{display:none\})\}/, 460))
  rewrite('dsh-client-ui-model-selection/lib/client.js', src => {
    const [rule, scope] = src.match(/\.([\w-]+)_menu\{[^{}]*position-anchor:var\(--dsh-model-anchor\);position-area:top span-left;[^{}]*\}/) ?? []
    assert(scope && src.includes(`.${scope}_trigger{anchor-name:var(--dsh-model-anchor)`), 'Missing model picker styles')
    // Without CSS anchors the fixed menu inherits a static position below
    // the full-height app. Keep all menu panes inside the WebView safe area.
    const menu = `@supports not (position-area:top span-left){.${scope}_menu[data-model-menu]{`
      + 'right:12px;bottom:72px;margin:0;max-width:min(420px,100vw - 24px);max-height:min(360px,100vh - 96px);overflow-y:auto}}'
    // Reserve the width of the other controls and let long names ellipsize.
    const trigger = '@supports not (container-type:inline-size){@media(max-width:460px){'
      + `.${scope}_trigger{max-width:max(106px,100vw - 212px)}}}`
    return replace(src, rule, rule + menu + trigger)
  })
}
