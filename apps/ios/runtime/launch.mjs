/** Run the release CLI with iOS package management disabled. */
import { join } from 'node:path'
import { runCli } from '@deepseek-ai/dsh/lib/bin.js'

if (process.argv[2] === 'plugin') {
  console.error('DeepSeek Harness does not include pnpm plugin management.')
  process.exitCode = 2
} else {
  await runCli({ packageManager: { command: join(import.meta.dirname, 'no-plugins') } })
}
