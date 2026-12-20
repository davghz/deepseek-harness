/** Run profile package operations with the app's pinned, single-threaded pnpm. */
import { join } from 'node:path'
import { runCli } from '@deepseek-ai/dsh/lib/bin.js'

await runCli({
  packageManager: {
    command: '/var/jb/bin/sh',
    args: [process.execPath, join(import.meta.dirname, 'node_modules/pnpm/dist/pnpm.mjs')],
    env: { PNPM_MAX_WORKERS: '1' }
  }
})
