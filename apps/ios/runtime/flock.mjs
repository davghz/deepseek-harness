/** Nonblocking flock on the descriptor owned by the DSH session store. */
import { getSystemErrorName } from 'node:util'

let system
async function openSystem() {
  const { dlopen, getInt32 } = await import('node:ffi')
  const library = dlopen('/usr/lib/libSystem.B.dylib', {
    __error: { arguments: [], return: 'pointer' },
    flock: { arguments: ['i32', 'i32'], return: 'i32' },
  })
  return { library, getInt32 }
}

/**
 * @param fd Open file descriptor. Closing the descriptor releases its lock.
 * @returns Resolves on acquisition and rejects on contention or a system error.
 */
export async function tryLockExclusive(fd) {
  if (!Number.isInteger(fd) || fd < 0 || fd > 2147483647) throw new RangeError('Invalid lock fd')
  const { library, getInt32 } = await (system ??= openSystem())
  const { flock, __error } = library.functions
  const address = __error()
  const LOCK_EX = 2
  const LOCK_NB = 4
  if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    const errno = getInt32(address, 0)
    const code = getSystemErrorName(-errno)
    throw Object.assign(new Error(`flock failed (${code})`), { code, errno, syscall: 'flock' })
  }
}
