// This classic script must run before the server's inline Promise.withResolvers() call.
(() => {
  'use strict'
  function install(object, name, value) {
    if (name in object) return
    Object.defineProperty(object, name, { value, configurable: true, writable: true })
  }

  install(Promise, 'withResolvers', function () {
    let resolve, reject
    const promise = new this((yes, no) => { resolve = yes; reject = no })
    return { promise, resolve, reject }
  })
  install(Promise, 'try', function (callback, ...args) {
    return new this(done => done(callback(...args)))
  })
  install(AbortSignal, 'any', inputs => {
    const signals = [...new Set(inputs)]
    if (!signals.every(signal => signal instanceof AbortSignal)) throw new TypeError('Invalid signal')
    const controller = new AbortController()
    function finish(event) {
      for (const signal of signals) signal.removeEventListener('abort', finish)
      controller.abort(event.target.reason)
    }
    const first = signals.find(signal => signal.aborted)
    if (first) controller.abort(first.reason)
    else for (const signal of signals) signal.addEventListener('abort', finish)
    return controller.signal
  })
  install(AbortSignal, 'timeout', delay => {
    const ms = Math.trunc(+delay)
    if (ms < 0 || !Number.isSafeInteger(ms)) throw new RangeError('Invalid timeout')
    const controller = new AbortController()
    function wait(left) {
      const slice = Math.min(left, 2147483647)
      setTimeout(() => {
        if (left > slice) wait(left - slice)
        else controller.abort(new DOMException('Timed out', 'TimeoutError'))
      }, slice)
    }
    wait(ms)
    return controller.signal
  })

  const array = Array.prototype
  install(array, 'toSorted', function (cmp) { return Array.from(this).sort(cmp) })
  install(array, 'toReversed', function () { return Array.from(this).reverse() })
  install(array, 'toSpliced', function (...args) {
    const copy = Array.from(this)
    copy.splice(...args)
    return copy
  })
  install(array, 'with', function (index, value) {
    const offset = Math.trunc(+index) || 0
    const at = offset < 0 ? this.length + offset : offset
    if (at < 0 || at >= this.length) throw new RangeError('Invalid array index')
    const copy = Array.from(this)
    copy[at] = value
    return copy
  })
  for (const method of ['findLastIndex', 'findLast']) {
    const index = method === 'findLastIndex'
    install(array, method, function (predicate, receiver) {
      if (typeof predicate !== 'function') throw new TypeError('Expected a function')
      for (let i = this.length - 1; i >= 0; i--) {
        const value = this[i]
        if (predicate.call(receiver, value, i, this)) return index ? i : value
      }
      return index ? -1 : undefined
    })
  }

  install(Object, 'hasOwn', (object, key) => Object.prototype.hasOwnProperty.call(object, key))
  install(Object, 'groupBy', (items, classify) => {
    const groups = Object.create(null)
    let index = 0
    for (const value of items) (groups[classify(value, index++)] ??= []).push(value)
    return groups
  })
  install(Map, 'groupBy', (items, classify) => {
    const groups = new Map()
    let index = 0
    for (const value of items) {
      const key = classify(value, index++)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(value)
    }
    return groups
  })
  for (const prototype of [Map.prototype, WeakMap.prototype]) {
    install(prototype, 'getOrInsert', function (key, fallback) {
      if (!this.has(key)) this.set(key, fallback)
      return this.get(key)
    })
    install(prototype, 'getOrInsertComputed', function (key, make) {
      if (typeof make !== 'function') throw new TypeError('Expected a function')
      if (!this.has(key)) this.set(key, make(key))
      return this.get(key)
    })
  }
  install(String.prototype, 'isWellFormed', function () { return !/[\uD800-\uDFFF]/u.test(this) })
  install(String.prototype, 'toWellFormed', function () {
    return String(this).replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
  })
  function parse(input, base) {
    try { return new URL(input, base) } catch (invalidURL) { return null }
  }
  install(URL, 'parse', parse)
  install(URL, 'canParse', (value, base) => parse(value, base) !== null)
  install(globalThis, 'requestIdleCallback', (work, options) => {
    const start = performance.now()
    return setTimeout(() => {
      const now = performance.now()
      const didTimeout = now - start >= (options?.timeout ?? Infinity)
      work({ didTimeout, timeRemaining: () => didTimeout ? 0 : Math.max(0, 8 - (performance.now() - now)) })
    }, 1)
  })
  install(globalThis, 'cancelIdleCallback', clearTimeout.bind(globalThis))
  install(globalThis, 'reportError', error => { setTimeout(() => { throw error }, 0) })
})()
