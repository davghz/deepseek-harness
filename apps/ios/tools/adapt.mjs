/** Adapt the verified 0.3.0-rc.3 release artifacts. Every edit checks its input. */
import assert from 'node:assert/strict'
import { patchClients } from './webkit.mjs'
import { join } from 'node:path'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'

const root = process.argv[2]
const modules = join(root, 'node_modules', '@deepseek-ai')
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
  src = section(src, 'if (options.host !== void 0 && isWildcardHost', 'if (options.port !== void 0', `if (options.host !== void 0 && !isLoopbackHost(options.host)) program.error("DeepSeek Harness requires a loopback address");
    `)
  return replace(src, 'openBrowser: options.open,', 'openBrowser: false,')
})

// The workspace picker mounts after onboarding. Its accessible name is localized.
// The header mask prints as a black rectangle on iOS 15. Keep its overflow clip.
rewrite('dsh-client-ui-conversation/lib/client.js', src => {
  // Restoring thousands of paragraph elements stalls WebKit 15. Keep large
  // plain drafts in one pre-wrapped text node as the paste path does. The
  // semantic draft, including blank lines and the end caret, stays intact.
  src = replace(src,
    'for(const line of text.split(`\n`)){const paragraph=es$1();',
    'const lines=text.split(`\n`,513);for(const line of lines.length>512?[text]:lines){const paragraph=es$1();')
  src = replace(src, '"aria-label":t(`hero.chooseWorkspace`)',
    '"data-ios-workspace":"1","aria-label":t(`hero.chooseWorkspace`)')
  return replace(src,
    'mask-image:linear-gradient(to left, transparent calc(.3 * var(--title-cluster-fade)), #000 var(--title-cluster-fade));',
    'mask-image:none;')
})

// In WebKit 15, the translated closed right panel adds a viewport to the
// frame's scroll width. Revealing a search caret can then push the entire
// workspace offscreen. Contain the overflow at the panel, preserving clip
// on engines that support it.
rewrite('dsh-client-ui-sidebar-right/lib/client.js', src => replace(src,
  'right:0;overflow:clip}', 'right:0;overflow:hidden;overflow:clip}'))

// WebKit 15 lacks container queries. Respect the preset's compact breakpoint.
rewrite('dsh-client-ui-agent-preset/lib/client.js', src => {
  const [rule, label] = src.match(/@container \(width<=540px\)\{(\.\w+_label\{display:none\})\}/) ?? []
  assert(rule, 'Missing compact preset style')
  return replace(src, rule, rule + '@supports not (container-type:inline-size){@media(max-width:540px){' + label + '}}')
})

patchClients(root)
