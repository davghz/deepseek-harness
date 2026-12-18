/** Media predicates in release order within each pinned client bundle. */
const inventory = new Map([
  ['client-locale', 'width<=767px'],
  ['client-ui-chat', 'width<=480px width<=767px'],
  ['client-ui-conversation', 'width<=767px width<=767px'],
  ['client-ui-exec-host', 'width<=600px'],
  ['client-ui-permission-presets', 'width<=767px'],
  ['client-ui-plan', 'width<=767px'],
  ['client-ui-plugin-manager', 'width<=767px'],
  ['client-ui-schedule', 'width<=767px width<=1100px width<=760px width<=400px'],
  ['client-ui-session-panel', 'width<=767px width>767px'],
  ['client-ui-settings-account', 'height<=760px width<=1200px height>=920px width<=1100px height<=560px'],
  ['client-ui-settings-general', 'width<=767px width<=767px'],
  ['client-ui-settings-models', 'width<=560px width<=560px width<=560px width<=560px'],
  ['client-ui-sidebar-documentpreview', 'width<768px'],
  ['client-ui-sidebar-files', 'width<768px width>=768px'],
  ['client-ui-theme', 'width<=767px width<=767px'],
  ['client-ui-trajectory', 'width<=760px'],
  ['client-ui-user-questions', 'width<=720px width<=720px'],
  ['experimental-client-ui-forge', 'width<=600px'],
  ['experimental-client-ui-voice-input', 'width<=480px'],
  ['session-auto-resume', 'width<=480px']
].map(([name, ranges]) => ['dsh-' + name + '/lib/client.js', ranges]))

// WebKit 15 only accepts inclusive min/max features. Move strict bounds
// inward by a fraction of a CSS pixel so integer breakpoints stay exclusive.
function legacyRange(predicate) {
  const match = /^(width|height)\s*([<>]=?)\s*(\d+)px$/.exec(predicate)
  if (!match) throw new Error('Review unsupported media range: ' + predicate)
  const [, dimension, operator, pixels] = match
  const max = operator.startsWith('<')
  let bound = Number(pixels)
  if (operator.length === 1) bound += max ? -0.02 : 0.02
  return '(' + (max ? 'max-' : 'min-') + dimension + ':' + bound + 'px)'
}

// Only the compiler's literal stylesheet bodies reach this pass. Consume
// comments and quoted CSS tokens whole, leaving @container rules intact.
function lowerMedia(css) {
  const tokens = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@media\b([^{]*)\{/g
  const ranges = []
  const output = css.replace(tokens, (token, condition) => {
    if (!condition || !/[<>]/.test(condition)) return token
    const match = /^ \(([^()]+)\)$/.exec(condition)
    if (!match) throw new Error('Review changed media query: ' + condition)
    ranges.push(match[1])
    return '@media ' + legacyRange(match[1]) + '{'
  })
  return { output, ranges }
}

export { inventory, legacyRange, lowerMedia }
