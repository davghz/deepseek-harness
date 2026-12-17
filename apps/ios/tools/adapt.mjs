/** Adapt the verified 0.3.0-rc.3 release artifacts. Every edit checks its input. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'

const root = process.argv[2]
const modules = join(root, 'node_modules', '@deepseek-ai')
const require = createRequire(join(root, 'launch.mjs'))
const { parse } = require('acorn')
const walk = require('acorn-walk')

function rewrite(file, change) {
  const location = join(modules, file)
  const input = readFileSync(location, 'utf8')
  const output = change(input)
  assert.notEqual(output, input, `No iOS changes in ${file}`)
  writeFileSync(location, output)
}

// Refuse a release whose expected text moved or became ambiguous.
function replace(source, from, to) {
  const index = source.indexOf(from)
  assert(index >= 0 && index === source.lastIndexOf(from), `Expected one match for ${from.slice(0, 80)}`)
  return source.slice(0, index) + to + source.slice(index + from.length)
}

function section(source, start, end, text) {
  const left = source.indexOf(start)
  const right = source.indexOf(end, left + start.length)
  assert(left >= 0 && right > left && left === source.lastIndexOf(start), `Missing section ${start}`)
  return source.slice(0, left) + text + source.slice(right)
}

for (const file of ['index.js', 'worker/profile-resolution-bootstrap.js']) {
  rewrite(`dsh-app-boot/lib/${file}`, src => replace(src,
    'createRequire(import.meta.url)("node-addon-require-builtin")',
    '{ requireBuiltin: createRequire(import.meta.url) }'))
}
renameSync(join(root, 'flock.mjs'), join(modules, 'node-addon-system/lib/flock.js'))

// node26 on iOS cannot run user Worker threads. Keep the same verifier,
// concurrency limit, abort checks and digest validation on the main isolate.
rewrite('dsh-session-persistence-jsonl/lib/index.js', src => {
  src = replace(src, 'import { Worker } from "node:worker_threads";', '')
  return section(src, 'function workerSpawn(request)', 'function verifierAbortError(signal)', `
function verifyCurrentGenerationInWorker(path, compression, expectedId, expectedEventCount, expectedPrefix, signal) {
  return verificationScheduler.run(async () => {
    signal?.throwIfAborted();
    const checked = await defaultGenerationRuntime.verify(path, compression, expectedId, expectedEventCount, expectedPrefix);
    signal?.throwIfAborted();
    return checked;
  }, signal);
}
`)
})

rewrite('dsh-util-ripgrep/lib/index.js', src => section(src,
  'import { join, parse } from "node:path";', '\n/**\n* Start packaged ripgrep', `
async function resolveRgPath() {
  const path = "/var/jb/usr/bin/rg";
  if (!existsSync(path)) throw new Error("Install rootless ripgrep to use search.");
  return path;
}
`))

// Keep unavailable desktop integrations from attempting native addon loads.
rewrite('dsh-attachment-local/lib/index.js', src => replace(src,
  'const requireSharp = createLazyRequire("sharp", import.meta.url);',
  'function requireSharp() { throw new AttachmentError("Raster attachments need Sharp on iOS.", "INVALID_IMAGE"); }'))
rewrite('dsh-experimental-speech-to-text-sensevoice/lib/index.js', src => replace(src,
  'const { lock, modelRoot, paths } = resolveRuntime(config);', `if (process.platform === "ios") throw new Error("Local speech recognition needs Sherpa on iOS.");
  const { lock, modelRoot, paths } = resolveRuntime(config);`))
rewrite('dsh-subprocess-local/lib/index.js', src => section(src,
  'async spawnTerminal(spec) {', '\n};\n/** Whether ', `async spawnTerminal() {
    throw new SubprocessError("Interactive terminals need node-pty on iOS.", "SUBPROCESS_PTY_UNAVAILABLE");
  }`))
rewrite('dsh-sandbox-local/lib/index.js', src => replace(src,
  'darwin: ["seatbelt"],', 'darwin: ["seatbelt"], ios: [],'))
rewrite('dsh-host-directory-picker-auto/lib/index.js', src => replace(src,
  'if (facts.platform === "darwin" || facts.platform === "win32") return "native";',
  'if (facts.platform === "ios") return "browse";\n\tif (facts.platform === "darwin" || facts.platform === "win32") return "native";'))

rewrite('dsh-web-app/lib/startup.js', src => {
  src = replace(src, 'import { isWildcardHost }', 'import { isLoopbackHost }')
  src = section(src, 'bind address: one concrete', '").option("--no-open"', 'loopback address (default 127.0.0.1)')
  src = section(src, '  dsh --profile web --host 10.', '  dsh --profile web --tls-cert', '')
  src = section(src, 'if (options.host !== void 0 && isWildcardHost', 'if (options.port !== void 0', `if (options.host !== void 0 && !isLoopbackHost(options.host)) program.error("DSH Local requires a loopback address");
    `)
  return replace(src, 'openBrowser: options.open,', 'openBrowser: false,')
})

// Preserve the original match offsets, captures and global lastIndex on
// WebKit versions without RegExp lookbehind. Do not consume the separator.
function atBoundary(pattern, separator) {
  pattern.exec = function (input) {
    for (;;) {
      const hit = RegExp.prototype.exec.call(this, input)
      if (!hit || hit.index === 0) return hit
      const before = input.slice(Math.max(0, hit.index - 2), hit.index)
      if (separator.test(before)) return hit
      this.lastIndex = hit.index + 1
    }
  }
  return pattern
}

const raw = String.raw
for (const [name, original, simpler, boundary] of [
  ['goal', raw`/(?<!\S)\//gu`, raw`/\//gu`, raw`/\s$/u`],
  ['skill', raw`/(?<!\S)\/([\w-]+)(?!\S)/gu`, raw`/\/([\w-]+)(?!\S)/gu`, raw`/\s$/u`],
  ['reference', raw`/(?<!\S)(@"[^"\n]+"|@[^\s]+)/gu`, raw`/(@"[^"\n]+"|@[^\s]+)/gu`, raw`/\s$/u`],
  ['primitives', raw`/(?<=^|\s|\p{P}|\p{S})([-.\w+]+)@([-\w]+(?:\.[-\w]+)+)/gu`,
    raw`/([-.\w+]+)@([-\w]+(?:\.[-\w]+)+)/gu`, raw`/[\s\p{P}\p{S}]$/u`],
]) {
  rewrite(`dsh-client-ui-${name}/lib/client.js`, src => replace(src, original,
    `(${atBoundary.toString()})(${simpler}, ${boundary})`))
}

// Use Acorn ranges so embedded scripts, strings and comments are left intact.
const pdfURL = raw`/\b(?:https?:\/\/|mailto:|www\.)(?:[^\s\p{P}<>]|\/|[^\s\[\]]+[^\s\p{P}<>])+|(?=\p{L})[^\s@\p{Ps}\p{Pe}<>]{1,64}@((?:[^\s\p{P}<>]|-){1,63}(?:\.(?:[^\s\p{P}<>]|-){1,63})+)/gu`
for (const [file, blocks, sets] of [
  ['dsh-web-frontend/dist/assets/index-DhwETCdw.js', 2, 0],
  ['dsh-client-ui-sidebar-documentpreview/lib/client.pdf.js', 2, 1],
  ['dsh-client-ui-sidebar-terminal/lib/client.terminal.js', 18, 0],
]) {
  rewrite(file, src => {
    const edits = []
    let count = 0
    const tree = parse(src, { ecmaVersion: 'latest', sourceType: 'module' })
    walk.simple(tree, {
      StaticBlock(node) {
        const body = src.slice(node.start + 'static'.length, node.end)
        edits.push([node.start, node.end, `static #iosInit${count++} = (() => ${body})();`])
      },
      Literal(node) {
        if (node.regex?.flags.includes('v')) {
          assert(node.raw.startsWith(raw`/\b(?:https?:\/\/|mailto:|www\.)`))
          edits.push([node.start, node.end, pdfURL])
        }
      },
    })
    assert.equal(count, blocks)
    assert.equal(edits.length, blocks + sets)
    for (const [from, to, replacement] of edits.reverse()) {
      src = src.slice(0, from) + replacement + src.slice(to)
    }
    return src
  })
}

// The workspace picker mounts after onboarding. Its accessible name is localized.
// The header mask prints as a black rectangle on iOS 15. Keep its overflow clip.
rewrite('dsh-client-ui-conversation/lib/client.js', src => {
  src = replace(src, '"aria-label":t(`hero.chooseWorkspace`)',
    '"data-ios-workspace":"1","aria-label":t(`hero.chooseWorkspace`)')
  return replace(src,
    'mask-image:linear-gradient(to left, transparent calc(.3 * var(--title-cluster-fade)), #000 var(--title-cluster-fade));',
    'mask-image:none;')
})

// WebKit 15 lacks container queries. Respect the preset's compact breakpoint.
rewrite('dsh-client-ui-agent-preset/lib/client.js', src => {
  const [rule, label] = src.match(/@container \(width<=540px\)\{(\.\w+_label\{display:none\})\}/) ?? []
  assert(rule, 'Missing compact preset style')
  return replace(src, rule, rule + '@supports not (container-type:inline-size){@media(max-width:540px){' + label + '}}')
})

const dist = 'dsh-web-frontend/dist'
renameSync(join(root, 'webkit.js'), join(modules, dist, 'assets/ios.js'))
rewrite(`${dist}/index.html`, src => replace(src, '<script type="module"',
  '<script src="./assets/ios.js"></script>\n    <script type="module"'))
