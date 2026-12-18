'use strict'

// The pinned iPhoneOS runtime needs the same flags in every fork. iOS accepts
// the shell executable as a spawn target but rejects the two scripts directly.
const { join } = require('node:path')
const { ChildProcess } = require('node:child_process')
if (process.platform !== 'ios' || process.version !== 'v26.13.0' ||
    !process.execArgv.includes('--single-threaded') || !process.execArgv.includes('--expose-internals')) {
  throw new Error('DeepSeek Harness requires node26 26.13.0-2 with --single-threaded --expose-internals')
}
const internal = require('internal/child_process')
process.execPath = join(__dirname, 'node')
const owned = new Set([process.execPath, join(__dirname, 'no-plugins')])
const shell = '/var/jb/bin/sh'

function adaptSpawn(target, method) {
  const spawn = target[method]
  target[method] = function (options) {
    if (!owned.has(options.file)) return spawn.call(this, options)
    const args = [shell, options.file, ...options.args.slice(1)]
    return spawn.call(this, { ...options, file: shell, args })
  }
}

adaptSpawn(ChildProcess.prototype, 'spawn')
adaptSpawn(internal, 'spawnSync')
