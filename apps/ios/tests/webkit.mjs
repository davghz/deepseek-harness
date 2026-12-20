/** Verify the assembled client scripts under a current Node runtime. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { lowerMedia } from '../tools/media.mjs'
import { clients, patterns, blocks } from '../tools/webkit.mjs'

const require = createRequire(import.meta.url)
const modules = path.resolve(process.argv[2], 'node_modules')
const root = path.join(modules, '@deepseek-ai')
const dist = path.join(root, 'dsh-web-frontend/dist')
const acorn = require(path.join(modules, 'acorn'))
const walk = require(path.join(modules, 'acorn-walk'))
const polyfills = fs.readFileSync(path.join(dist, 'assets/ios.js'), 'utf8')
assert.equal(polyfills, fs.readFileSync(path.join(import.meta.dirname, '../runtime/webkit.js'), 'utf8'))
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
const tag = '<script src="./assets/ios.js"></script>'
assert(html.includes(tag) && html.indexOf(tag) < html.indexOf('<script type="module"'))

// A supporting browser takes the last declaration. Older WebKit ignores
// the unsupported value and must still clip the closed panel.
const sidebar = fs.readFileSync(path.join(root, 'dsh-client-ui-sidebar-right/lib/client.js'), 'utf8')
assert.match(sidebar, /right:0;overflow:hidden;overflow:clip\}[^{}]*:not\(\[data-sidebar-right-open\]\)/u)

// WebKit 15 silently discards range queries. A syntactically valid client
// can still show the 212px desktop rail inside a 327px Settings dialog.
const untouched = `/* @media (width<=9px){} */.x{content:"@media (height>7px){"}`
  + "@container card (width<=440px){.y{content:'@media (width<5px){'}}@media (hover:hover){}"
assert.equal(lowerMedia(untouched).output, untouched)
assert.throws(() => lowerMedia('@media (width<48em){}'), /unsupported media range/)
assert.throws(() => lowerMedia('@media (width<768px) and (hover:hover){}'), /changed media query/)
assert.equal(lowerMedia('@media (width<=767px){}@media (width<768px){}@media (height>=920px){}@media (width>767px){}').output,
  '@media (max-width:767px){}@media (max-width:767.98px){}@media (min-height:920px){}@media (min-width:767.02px){}')

const bundle = name => fs.readFileSync(path.join(root, 'dsh-' + name, 'lib/client.js'), 'utf8')
const settings = bundle('client-ui-settings-general')
const shell = settings.split('SettingsRoot.module.css":{text:context=>`')[1]?.split('`')[0]
assert(shell)
const compact = shell.split('@media (max-width:767px){')[1]
assert(compact, 'Settings needs the WebKit 15 max-width breakpoint')
assert.match(compact, /_panel\{[^}]*width:100%;max-width:none;height:100%\}/)
assert.match(compact, /_navList\{[^}]*flex-direction:row;[^}]*overflow:auto hidden\}/)
assert.match(compact, /_options\{padding:0 16px 24px\}/)
assert.match(bundle('client-ui-settings-account'), /_card\{flex-direction:column;align-items:stretch;gap:8px\}/)
const models = bundle('client-ui-settings-models')
assert.match(models, /_addModes \[role=tablist\]\{[^}]*grid-auto-columns:minmax\(0,1fr\)/)
const row = models.match(/@container [\w-]+_model-row \(width<=440px\)\{((?:[^{}]+\{[^{}]+\})+)\}/)
assert(row && row[1].includes('_modelNameLabel{display:block}'))
assert(models.includes('@supports not (container-type:inline-size){@media(max-width:440px){' + row[1] + '}}'))
const picker = bundle('client-ui-model-selection')
const scope = picker.match(/\.([\w-]+)_trigger\{anchor-name:var\(--dsh-model-anchor\)/)?.[1]
assert(scope)
assert(picker.includes(`@supports not (position-area:top span-left){.${scope}_menu[data-model-menu]{`
  + 'right:12px;bottom:72px;margin:0;max-width:min(420px,100vw - 24px);max-height:min(360px,100vh - 96px);overflow-y:auto}}'))
assert(picker.includes(`@supports not (container-type:inline-size){@media(max-width:460px){.${scope}_trigger{max-width:max(106px,100vw - 212px)}}}`))
assert.match(bundle('client-ui-conversation'),
  /@media\(max-width:560px\)\{\.([\w-]+)_tools,\.\1_modes,\.\1_trailing\{gap:8px\}/)
assert.match(bundle('client-ui-permission-presets'),
  /@media\(max-width:460px\)\{\.([\w-]+)_triggerIcon~\.\1_triggerLabel\{display:none\}/)
const filesPane = bundle('client-ui-sidebar-files')
assert(filesPane.includes('const FULLSCREEN_QUERY=`(max-width:767.98px)`'))
assert(filesPane.includes('window.matchMedia(`(max-width:767.98px)`)'))
assert(bundle('timeline').includes('const SIDEBAR_AUTO_OPEN_QUERY=`(min-width:768.02px)`'))

const files = clients(root)
let responsive = 0
let queries = 0
assert.equal(files.length, 191)
let fields = 0
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  assert(!/@media\b[^{}`"']*[<>][^{}`"']*\{/i.test(source), 'unconverted media range in ' + file)
  assert(!/[`'"]\((?:width|height)\s*[<>]=?\s*\d+px\)[`'"]/.test(source), 'unconverted JS range in ' + file)
  const countQueries = source.match(/@media \((?:min|max)-(?:width|height):[\d.]+px\)\{/g)?.length ?? 0
  if (countQueries) responsive++
  queries += countQueries
  const ast = acorn.parse(source, { ecmaVersion: 2022, sourceType: 'module' })
  let count = 0
  walk.simple(ast, {
    StaticBlock() { assert.fail('unsupported static block in ' + file) },
    PropertyDefinition(node) {
      if (node.static && node.key.name?.startsWith('dshIosInit')) count++
    },
    Literal(node) {
      if (node.regex) assert(!/\(\?<[!=]/.test(node.regex.pattern), file)
    }
  })
  assert.equal(count, blocks.get(file) || 0, file)
  fields += count
  if (patterns.has(file)) assert(source.includes(patterns.get(file)[1]), file)
}
assert.equal(fields, 22)
assert.equal(queries, 38)
assert.equal(responsive, 19)
console.log('PASS compact Settings, model editor and picker, 38 media queries across 19 bundles and 3 JS checks')

// Compare native modern semantics against the shipped substitutions, including
// global lastIndex, captures and the use of .test() in the goal plugin.
const samples = [
  '🧭first@example.com,中-a@b.d', '', '/goal /go-go', 'a/goal /goal!\t/goal', '🐋 /go\u00a0/stop', 'x/abc /def x@path @ok',
  'xx@"quoted @allowed path" @more', '@"a b" @foo/ @"/space path/"', 'a@x.test @b.c @c',
  'éabc+d@a.test, αfoo@b.c /mail+me@foo.co', 'x🧭a@b.c 𐐀bad@x.y',
  'name.foo@sub.domain.org punctuation：me@ex.co', 'a\u0301a@b.net\nhello@example.com',
  'https://foo.test/a?[x] mailto:ab@foo-bar.test', 'www.example.org/ ok@foo.bar!',
  'a@foo.bar <http://one.test> 日本@世界.日本 www.a-b.xy/x.', 'A@b-9.c2 /bad.foo @abc /good'
]
function matches(re, text, from) {
  re.lastIndex = from
  const results = []
  for (let m; (m = re.exec(text));) {
    assert(m[0].length && results.length <= text.length)
    results.push([m.index, re.lastIndex, ...m])
  }
  return [...results, re.lastIndex]
}
let cases = 0
for (const [file, [original, replacement]] of patterns) {
  const before = vm.runInNewContext(original)
  const after = vm.runInNewContext(replacement)
  for (const text of samples) {
    for (let i = 0; i <= text.length; i++) {
      assert.deepEqual(matches(after, text, i), matches(before, text, i), file)
      before.lastIndex = after.lastIndex = i
      assert.equal(after.test(text), before.test(text), file)
      cases++
    }
  }
}
console.log('PASS client syntax, 22 private fields,', cases, 'regex comparisons')

async function testPolyfills() {
  // No host globals are deleted. Use subclasses for the browser APIs.
  const context = vm.createContext({
    assert, AbortController, DOMException, URL: class extends URL {},
    AbortSignal: class extends AbortSignal {}, setTimeout, clearTimeout, performance
  })
  const run = code => vm.runInContext(code, context)
  run(`
    const native = [Promise.withResolvers, Promise.try, AbortSignal.any, AbortSignal.timeout,
      Array.prototype.toSorted, String.prototype.toWellFormed, URL.canParse, Map.groupBy]
  `)
  run(polyfills)
  run(`
    const current = [Promise.withResolvers, Promise.try, AbortSignal.any, AbortSignal.timeout,
      Array.prototype.toSorted, String.prototype.toWellFormed, URL.canParse, Map.groupBy]
    assert(current.every((fn, i) => typeof fn === 'function' && (!native[i] || fn === native[i])))
    for (const [obj, keys] of [
      [Array.prototype, ['toSorted','toReversed','toSpliced','with','findLast','findLastIndex']],
      [String.prototype, ['toWellFormed','isWellFormed']], [Object, ['groupBy','hasOwn']],
      [Map, ['groupBy']], [Map.prototype, ['getOrInsert','getOrInsertComputed']],
      [Promise, ['withResolvers','try']]
    ]) for (const name of keys) delete obj[name]
  `)
  // Supply independent old browser globals while retaining real AbortSignals.
  context.URL = function (...args) { return new URL(...args) }
  context.AbortSignal = function () {}
  context.AbortSignal.prototype = AbortSignal.prototype
  run(polyfills)
  run('const marker = Promise.withResolvers')
  run(polyfills)
  await run(`
    (async () => {
      assert.equal(marker, Promise.withResolvers)
      assert(!Object.keys(Promise).includes('withResolvers'))
      ;(globalThis.__DSH_BOOT_READY__ ??= Promise.withResolvers()).resolve()
      await __DSH_BOOT_READY__.promise
      assert.equal(await Promise.try(v => v + 1, 3), 4)
      await assert.rejects(Promise.try(() => { throw new Error('failure') }), /failure/)
      const a = [1, 4, 2]
      assert.equal(a.toSorted().join(), '1,2,4')
      assert.equal(a.toReversed().join(), '2,4,1')
      assert.equal(a.toSpliced(1, 1).join(), '1,2')
      assert.equal(a.with(-1, 9).join(), '1,4,9')
      assert.throws(() => a.with(2**32, 1), RangeError)
      assert.equal(a.findLastIndex(n => n % 2 === 0), 2)
      assert.equal(a.findLast(n => n > 1), 2)
      assert.equal(a.join(), '1,4,2')
      assert.equal('🐋\\ud800'.toWellFormed(), '🐋�')
      assert(!'\\udc00'.isWellFormed() && '🐋'.isWellFormed())
      assert(Object.hasOwn(Object.groupBy(a, () => '__proto__'), '__proto__'))
      assert.equal(Map.groupBy(a, x => x % 2).get(0).join(), '4,2')
      const map = new Map()
      map.getOrInsert('k', 7)
      assert.equal(map.getOrInsertComputed('k', () => 8), 7)
      assert(URL.canParse('/a', 'http://localhost'))
      assert.equal(URL.parse('invalid'), null)
      const first = new AbortController(), second = new AbortController()
      const combined = AbortSignal.any([first.signal, second.signal, first.signal])
      second.abort('second')
      first.abort('first')
      assert.equal(combined.reason, 'second')
      assert.equal(AbortSignal.any([first.signal, second.signal]).reason, 'first')
      assert(!AbortSignal.any([]).aborted)
      const timeout = AbortSignal.timeout(5)
      await new Promise(resolve => timeout.addEventListener('abort', resolve))
      assert.equal(timeout.reason.name, 'TimeoutError')
      cancelIdleCallback(requestIdleCallback(() => assert.fail('cancelled callback ran')))
      const idle = await new Promise(resolve => requestIdleCallback(resolve))
      assert(idle.timeRemaining() >= 0)
      const expired = await new Promise(resolve => requestIdleCallback(resolve, {timeout: 0}))
      assert(expired.didTimeout)
      assert.equal(expired.timeRemaining(), 0)
    })()
  `)
  console.log('PASS classic script with missing features and native method preservation')
}
const deadline = setTimeout(() => assert.fail('polyfill test stalled'), 5000)
try {
  await testPolyfills()
} finally {
  clearTimeout(deadline)
}
