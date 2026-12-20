/** Adapt the verified workspace artifacts. Every edit checks its input. */
import assert from 'node:assert/strict'
import { legacyRange } from './media.mjs'
import { patchModelMenu } from './model-menu.mjs'
import { patchProviderSettings } from './provider-settings.mjs'
import { patchImages } from './image.mjs'
import { patchTerminalKeys } from './terminal-keys.mjs'
import { patchTerminal } from './terminal.mjs'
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

// A saved default and an older session can each name the retired iPhone route.
// Keep lastUsed factual, and retire a pending choice after its native request.
const selectionImport = "import { iosSelection } from '../../../../selection.mjs'\n"
rewrite('dsh-agent-default-model/lib/index.js', src => selectionImport + replace(src,
  'function selection(settings) {',
  'function selection(settings) {\n  settings = iosSelection(settings);'))
rewrite('dsh-agent/lib/index.js', src => {
  src = replace(src, 'next: state.pending ?? state.lastUsed', 'next: iosSelection(state.pending ?? state.lastUsed)')
  src = replace(src, 'return state.pending ?? state.lastUsed;', 'return iosSelection(state.pending ?? state.lastUsed);')
  return selectionImport + replace(src,
    'const pending = sameModelSelection(state.pending, lastUsed) ? null : state.pending;',
    'const pending = sameModelSelection(state.pending, lastUsed) || sameModelSelection(iosSelection(state.pending), lastUsed) ? null : state.pending;')
})

// Keep the existing pi-ai adapter, provider ids and model catalog in both profiles.
renameSync(join(root, 'device-models.mjs'), join(modules, 'dsh-llm-pi-ai/lib/device-models.mjs'))
rewrite('dsh-llm-pi-ai/lib/index.js', src => {
  src = replace(src, 'const models = getBuiltinModels(provider);',
    'const models = iosCatalog(provider, getBuiltinModels(provider));')
  src = replace(src, 'const next = resolveProfiles(structuredClone(raw), "deferred");',
    'const next = resolveProfiles(iosProfiles(structuredClone(raw)), "deferred");')
  // Share the native iterator loop, including stream idle timeout and cancellation.
  const dispatch = 'const iterator = toStreamChunks(snapshot.models.streamSimple(model, context, {'
  src = replace(src, dispatch, `const device = await deviceLogin(profile, model, snapshot.models, apiKey, watchdog.signal, catalogModels, this.config.auth?.credentials);
      const iterator = device ? deviceReply(device, { ...options, signal: watchdog.signal }, converted)
        : toStreamChunks(snapshot.models.streamSimple(model, context, {`)
  return "import { iosCatalog, iosProfiles, deviceLogin, deviceReply } from './device-models.mjs'\n" + src
})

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

patchImages(root, modules, rewrite, replace, section)
patchTerminal(root, modules, rewrite, replace, section)

rewrite('dsh-experimental-speech-to-text-sensevoice/lib/index.js', src => replace(src,
  'const { lock, modelRoot, paths } = resolveRuntime(config);', `if (process.platform === "ios") throw new Error("Local speech recognition needs Sherpa on iOS.");
  const { lock, modelRoot, paths } = resolveRuntime(config);`))
rewrite('dsh-sandbox-local/lib/index.js', src => replace(src,
  'darwin: ["seatbelt"],', 'darwin: ["seatbelt"], ios: [],'))
// The app already creates this private folder. iOS has no desktop Documents
// lookup command. Respect explicit directory overrides and existing workspaces.
rewrite('dsh-api-workspace-controller/lib/index.js', src => replace(src,
  'let directory = documentsDirectory;',
  'if (platform === "ios" && documentsDirectory === undefined) return paths.join(internals.home ?? homedir(), "Workspace");\n  let directory = documentsDirectory;'))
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

// Keep the Files pane and Timeline decisions consistent with their CSS.
rewrite('dsh-client-ui-sidebar-files/lib/client.js', src => {
  const compact = legacyRange('width < 768px')
  src = replace(src, 'const FULLSCREEN_QUERY=`(width < 768px)`', 'const FULLSCREEN_QUERY=`' + compact + '`')
  return replace(src, 'window.matchMedia(`(width < 768px)`)', 'window.matchMedia(`' + compact + '`)')
})
rewrite('dsh-timeline/lib/client.js', src => replace(src,
  'const SIDEBAR_AUTO_OPEN_QUERY=`(width > 768px)`',
  'const SIDEBAR_AUTO_OPEN_QUERY=`' + legacyRange('width > 768px') + '`'))

// Keep the container rules for newer WebKit. Reuse only these compact
// declarations at phone widths on engines without container queries.
function compact(src, pattern, width) {
  const [rule, body] = src.match(pattern) ?? []
  assert(body, 'Missing compact rule ' + pattern)
  return replace(src, rule, rule + '@supports not (container-type:inline-size){@media(max-width:' + width + 'px){' + body + '}}')
}

// CSS Modules scopes change between source builds. Match the full rule
// and use its own scope for every related fallback selector.
function scoped(src, pattern, fallback) {
  const [anchor, scope] = src.match(pattern) ?? []
  assert(scope, 'Missing scoped rule ' + pattern)
  return replace(src, anchor, anchor + fallback(scope))
}

rewrite('dsh-client-ui-agent-preset/lib/client.js', src => {
  src = compact(src, /@container \(width<=540px\)\{(\.[\w-]+_label\{display:none\})\}/, 540)
  // The invisible centered tooltip would widen the entire options scroller.
  return scoped(src, /\.([\w-]+)_iconButton:focus-visible:after\{opacity:1\}/,
    id => `@media(max-width:560px){.${id}_iconButton:after{left:auto;right:0;transform:none}}`)
})
rewrite('dsh-client-ui-schedule/lib/client.js', src => compact(src,
  /@container \(width<=600px\)\{(\.[\w-]+_recommendationGrid\{grid-template-columns:minmax\(0,1fr\)\})\}/, 600))
// Settings and the appearance card each inset both edges by 16px.
rewrite('dsh-client-ui-theme/lib/client.js', src => compact(src,
  /@container [\w-]+_appearance \(width<=359px\)\{(\.[\w-]+_cubeRow\{grid-template-columns:minmax\(0,1fr\)\})\}/, 423))
rewrite('dsh-client-ui-settings-models/lib/client.js', src => {
  src = compact(src, /@container [\w-]+_model-row \(width<=440px\)\{((?:\.[\w-]+_[^{}]+\{[^{}]+\})+)\}/, 440)
  // Keep both provider tabs and their equal-width sliding indicator inside the card.
  return scoped(src, /\.([\w-]+)_addModes\{flex-direction:column;align-items:flex-start;gap:8px;display:flex\}/,
    id => '@media(max-width:560px){'
      + `.${id}_addModes [role=tablist]{box-sizing:border-box;width:100%;grid-auto-columns:minmax(0,1fr)}`
      + `.${id}_addModes [role=tab]{white-space:normal;overflow-wrap:break-word;height:auto;min-height:44px;padding:2px 6px}}`)
})
rewrite('dsh-client-ui-settings-account/lib/client.js', src => {
  // Leave a full line for the account link and let long names break inside the card.
  return scoped(src, /\.([\w-]+)_bonusValue\{justify-content:flex-end;align-items:center;gap:8px;display:flex\}/,
    id => '@media(max-width:560px){'
      + `.${id}_card{flex-direction:column;align-items:stretch;gap:8px}`
      + `.${id}_identityCopy,.${id}_accountInfo{overflow-wrap:break-word;overflow-wrap:anywhere}}`)
})

// Node on iOS has no Worker threads. Serialize pnpm's archive operations
// inside this package-manager process and preserve its integrity checks.
rewrite('../pnpm/dist/worker.js', src => {
  src = replace(src, 'parentPort.postMessage(await processMessage(message));', 'return await processMessage(message);')
  src = replace(src, 'parentPort.postMessage({', 'return ({')
  return replace(src, '\nstartWorker();', '\nexport { handleMessage };\nprocess.once("exit", closeStoreIndexes);')
})
rewrite('../pnpm/dist/pnpm.mjs', src => {
  src = section(src, 'async function restartWorkerPool() {', 'async function finishWorkers() {',
    'async function restartWorkerPool() { await finishWorkers(); }\n')
  return section(src, 'async function runInWorker(message, settle2) {', 'async function addFilesFromDir(opts3) {', `
let iosArchiveQueue = Promise.resolve();
async function runInWorker(message, settle2) {
  const work = iosArchiveQueue.then(async () => (await import('./worker.js')).handleMessage(message));
  iosArchiveQueue = work.then(() => undefined, () => undefined);
  return settle2(await work);
}
`)
})

patchModelMenu(rewrite, replace, compact)
patchProviderSettings(rewrite, replace)
patchTerminalKeys(root, modules, rewrite, replace, section)
patchClients(root)
