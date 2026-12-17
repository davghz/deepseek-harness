/** Keep the Web profile alive only while the app owns its stdin pipe. */
import { join } from 'node:path'

const parent = Number(process.env.DSH_APP_PID)
delete process.env.DSH_APP_PID
if (!Number.isSafeInteger(parent) || parent < 2 || parent !== process.ppid) process.exit(1)
process.umask(0o077)
process.chdir(join(process.env.HOME, 'Workspace'))

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), 5000).unref()
  process.kill(process.pid, 'SIGTERM')
}
process.stdin.once('end', shutdown).once('error', shutdown).resume()
process.stdin.unref()
setInterval(() => {
  if (process.ppid !== parent) shutdown()
}, 1500).unref()
process.argv = [process.execPath, join(import.meta.dirname, 'launch.mjs'),
  'web', '--host', '127.0.0.1', '--port', '0', '--no-open']
await import('./launch.mjs')
