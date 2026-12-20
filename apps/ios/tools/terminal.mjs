/** Bind the signed iOS relay to the built-in local terminal service. */
import { renameSync } from 'node:fs'
import { join } from 'node:path'

export function patchTerminal(root, modules, rewrite, replace, section) {
  renameSync(join(root, 'terminal.mjs'), join(modules, 'dsh-subprocess-local/lib/terminal.mjs'))
  rewrite('dsh-subprocess-local/lib/index.js', source => {
    source = replace(source,
      'const defaultShell = platform === "windows" ? process.env.ComSpec || void 0 : process.env.SHELL || userInfo().shell || void 0;',
      'const defaultShell = iosShell();')
    // Keep upstream argv and cancellation checks, environment filtering,
    // containment diagnostics and the provider's terminal teardown registry.
    source = section(source, 'const inspector = this.terminalInspector ?? createProcessInspector();', '\n};\n/** Whether ', `
    this.selectContainmentMode("terminal");
    return spawnIosTerminal(spec, targetEnvironment(spec), this.terminals);
  }`)
    return "import { iosShell, spawnIosTerminal } from './terminal.mjs'\n" + source
  })
}
