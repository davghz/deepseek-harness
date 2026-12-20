/** Lower only the pinned, parser-incompatible client syntax for WebKit 15. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { inventory, lowerMedia } from './media.mjs'

const raw = String.raw
const frontend = 'dsh-web-frontend/dist'
const entry = 'index-DhwETCdw.js'
const pdf = 'dsh-client-ui-sidebar-documentpreview/lib/client.pdf.js'
/** Expected class static block counts per release asset. */
const blocks = new Map([
  [frontend + '/assets/' + entry, 2],
  ['dsh-client-ui-sidebar-terminal/lib/client.terminal.js', 18],
  [pdf, 2]
])

// Keep the original captures and indices, even when the caller starts a
// search in the middle of a string. Inspect a full preceding code point.
// On rejection, resume at the next boundary, which can be *inside* a
// rejected quoted path or email. Only these four global regexes use exec
// (or test, which dispatches via exec). Native RegExp.prototype is untouched.
// Slice exactly one code point. A trailing Unicode class anchored with $
// skips some astral symbols in a cold Node 26 RegExp interpreter.
function bounded(pattern, boundary) {
  return `Object.assign(${pattern},{exec(text){
    const next=/${boundary}/gu;
    for(let m;(m=RegExp.prototype.exec.call(this,text));){
      const i=m.index;
      if(!i)return m;
      const start=i>1&&text.codePointAt(i-2)>0xffff?i-2:i-1;
      if(/^${boundary}/u.test(text.slice(start,i)))return m;
      next.lastIndex=i;
      if(!next.test(text)){this.lastIndex=0;return null}
      this.lastIndex=next.lastIndex;
    }
    return null
  }})`
}

// The PDF linkifier subtracts punctuation from non-space characters.
// Express subtraction with negated classes and restore ASCII hyphen in
// email domains. Preserve groups, quantifiers and the global flag.
const pdfLinks = raw`/\b(?:https?:\/\/|mailto:|www\.)(?:[\S--[\p{P}<>]]|\/|[\S--[\[\]]]+[\S--[\p{P}<>]])+|(?=\p{L})[\S--[@\p{Ps}\p{Pe}<>]]{1,64}@([\S--[[\p{P}--\-]<>]]{1,63}(?:\.[\S--[[\p{P}--\-]<>]]{1,63})+)/gv`
const pdfUnicode = raw`/\b(?:https?:\/\/|mailto:|www\.)(?:[^\s\p{P}<>]|\/|[^\s\[\]]+[^\s\p{P}<>])+|(?=\p{L})[^\s@\p{Ps}\p{Pe}<>]{1,64}@((?:[^\s\p{P}<>]|-){1,63}(?:\.(?:[^\s\p{P}<>]|-){1,63})+)/gu`

/** Pair each browser regex with its WebKit equivalent for differential checks. */
const patterns = new Map([
  ['goal', raw`/(?<!\S)\//gu`],
  ['primitives', raw`/(?<=^|\s|\p{P}|\p{S})([-.\w+]+)@([-\w]+(?:\.[-\w]+)+)/gu`],
  ['reference', raw`/(?<!\S)(@"[^"\n]+"|@[^\s]+)/gu`],
  ['skill', raw`/(?<!\S)\/([\w-]+)(?!\S)/gu`]
].map(([name, literal]) => {
  const left = name === 'primitives' ? raw`[\s\p{P}\p{S}]` : raw`\s`
  const pattern = '/' + literal.slice(literal.indexOf(')') + 1)
  return ['dsh-client-ui-' + name + '/lib/client.js', [literal, bounded(pattern, left)]]
}))
patterns.set(pdf, [pdfLinks, pdfUnicode])

/**
 * @param root Directory of the staged DeepSeek packages.
 * @returns Relative paths of client bundles and frontend scripts.
 */
function clients(root) {
  const files = []
  for (const dir of fs.readdirSync(root)) {
    const lib = path.join(root, dir, 'lib')
    if (!fs.existsSync(lib)) continue
    for (const name of fs.readdirSync(lib)) {
      if (/^client.*\.js$/.test(name)) files.push(dir + '/lib/' + name)
    }
  }
  for (const name of fs.readdirSync(path.join(root, frontend, 'assets'))) {
    if (name.endsWith('.js')) files.push(frontend + '/assets/' + name)
  }
  return files.sort()
}

/**
 * @param runtime Root directory of the assembled release.
 * @returns Nothing. Stops assembly on changed client syntax or layout.
 */
export function patchClients(runtime) {
  const modules = path.resolve(runtime, 'node_modules')
  const require = createRequire(import.meta.url)
  const acorn = require(path.join(modules, 'acorn'))
  const walk = require(path.join(modules, 'acorn-walk'))
  const root = path.join(modules, '@deepseek-ai')
  const files = clients(root)
  assert.equal(files.length, 190, 'review changed client inventory')
  for (const file of [...blocks.keys(), ...patterns.keys(), ...inventory.keys()]) assert(files.includes(file), file)

  const assets = path.join(root, frontend, 'assets')
  for (const name of fs.readdirSync(assets).filter(name => name.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(assets, name), 'utf8')
    assert.deepEqual(lowerMedia(css).ranges, [], 'review new standalone media ranges in ' + name)
  }

  for (const file of files) {
    const dest = path.join(root, file)
    let source = fs.readFileSync(dest, 'utf8')
    const edits = []
    const media = []
    const ranges = []
    let count = 0
    const parse = (ecmaVersion) => acorn.parse(source, { ecmaVersion, sourceType: 'module' })
    // PDF contains the sole ES2024 /v literal. All other inputs must
    // already satisfy the ES2022 grammar. Reparse every edited output.
    walk.simple(parse(file === pdf ? 2024 : 2022), {
      Property(node) {
        if (typeof node.key.value !== 'string' || !node.key.value.endsWith('.css')) return
        const body = node.value.properties?.find(p => p.key?.name === 'text')?.value.body
        if (body?.type !== 'TemplateLiteral') return
        const css = source.slice(body.start + 1, body.end - 1)
        if (!css.includes('@media')) return
        const lowered = lowerMedia(css)
        if (!lowered.ranges.length) return
        assert.equal(body.expressions.length, 0, 'dynamic responsive stylesheet in ' + file)
        ranges.push(...lowered.ranges)
        media.push([body, '`' + lowered.output + '`'])
      },
      StaticBlock(node) {
        assert(source.startsWith('static{', node.start), file)
        // Private fields keep static execution order, lexical this and
        // access to other private fields without adding visible properties.
        const field = '#dshIosInit' + count++
        assert(!source.includes(field), file)
        edits.push([node, `static ${field}=(()=>${source.slice(node.start + 6, node.end)})();`])
      },
      Literal(node) {
        if (!node.regex || !(/\(\?<[!=]/.test(node.regex.pattern) || node.regex.flags.includes('v'))) return
        const [old, replacement] = patterns.get(file) || []
        assert.equal(node.raw, old, 'unexpected browser regex in ' + file)
        edits.push([node, replacement])
      }
    })
    assert.equal(count, blocks.get(file) || 0, 'static block drift in ' + file)
    assert.equal(edits.length, count + Number(patterns.has(file)), 'regex drift in ' + file)
    assert.equal(ranges.join(' '), inventory.get(file) ?? '', 'media query drift in ' + file)
    edits.push(...media)
    if (!edits.length) continue
    let limit = source.length
    for (const [node, value] of edits.sort(([a], [b]) => b.start - a.start)) {
      assert(node.end <= limit, 'overlapping edits in ' + file)
      source = source.slice(0, node.start) + value + source.slice(node.end)
      limit = node.start
    }
    parse(2022)
    fs.writeFileSync(dest, source)
  }

  const index = path.join(root, frontend, 'index.html')
  const html = fs.readFileSync(index, 'utf8')
  const moduleTag = `<script type="module" crossorigin src="./assets/${entry}"></script>`
  const tag = '<script src="./assets/ios.js"></script>'
  assert.equal(html.split(moduleTag).length, 2)
  assert(html.includes('<head>') && html.indexOf('<head>') < html.indexOf(moduleTag))
  assert(html.indexOf(moduleTag) < html.indexOf('</head>') && html.indexOf('</head>') < html.indexOf('<body>'))
  assert(!html.includes('ios.js'))
  const polyfills = fs.readFileSync(path.join(runtime, 'webkit.js'), 'utf8')
  acorn.parse(polyfills, { ecmaVersion: 2021, sourceType: 'script' })
  fs.renameSync(path.join(runtime, 'webkit.js'), path.join(root, frontend, 'assets/ios.js'))
  fs.writeFileSync(index, html.replace(moduleTag, tag + '\n    ' + moduleTag))
  console.log('Checked 190 clients, lowered 38 media queries, 22 static blocks and 5 regexes for Safari')
}

export { patterns, clients, blocks }
