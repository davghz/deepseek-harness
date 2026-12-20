/** ImageIO implementation of the attachment store's raster operations. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const helper = fileURLToPath(new URL('../../../../dsh-image', import.meta.url))
const maxBytes = 50 * 1024 * 1024

function run(input, args) {
  return new Promise((resolve, reject) => {
    const child = execFile(helper, args, {
      encoding: 'buffer', maxBuffer: maxBytes + 1024, timeout: 30000, killSignal: 'SIGKILL', env: {},
    }, (error, stdout) => {
      const newline = stdout.indexOf(10)
      if (error || newline < 1 || newline > 1024) return reject(new Error('ImageIO conversion failed'))
      try {
        resolve({ info: JSON.parse(stdout.toString('utf8', 0, newline)), data: stdout.subarray(newline + 1) })
      } catch {
        reject(new Error('Invalid ImageIO reply'))
      }
    })
    child.stdin?.on('error', () => reject(new Error('ImageIO input failed')))
    child.stdin?.end(input)
  })
}

// ImageIO adds EXIF and color metadata even to fresh sRGB bitmaps. Retain
// only raster chunks on PNG and discard JPEG application/comment markers.
function rasterBytes(data, format, probe = false) {
  const png = format === 'png'
  let pos = png ? 8 : 2
  let start = 0
  const kept = []
  while (pos < data.length) {
    let end, drop
    if (png) {
      end = pos + 12 + data.readUInt32BE(pos)
      const type = data.toString('latin1', pos + 4, pos + 8)
      drop = !['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)
    } else {
      const marker = data[pos + 1]
      if (data[pos] !== 255 || marker === 218 || marker === 217) break
      end = pos + 2 + data.readUInt16BE(pos + 2)
      // A standard JFIF header without an embedded thumbnail is just a format marker.
      const jfif = marker === 224 && end === pos + 18 && data.toString('latin1', pos + 4, pos + 9) === 'JFIF\0'
      drop = !jfif && ((marker >= 224 && marker <= 239) || marker === 254)
    }
    if (end > data.length) throw new Error('Truncated image segment')
    if (drop) {
      if (probe) return undefined
      if (start < pos) kept.push(data.subarray(start, pos))
      start = end
    }
    pos = end
  }
  if (!start) return data
  kept.push(data.subarray(start))
  return Buffer.concat(kept)
}

class Image {
  constructor(data) {
    if (!data.length || data.length > maxBytes) throw new Error('Invalid image length')
    this.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }

  async metadata() {
    const { data } = this
    const { info } = await run(data, ['info'])
    // ImageIO reports implicit profiles even when no profile is embedded.
    // Normalize GIF and WebP to single-frame PNG or JPEG before storage.
    info.hasProfile = (info.format !== 'png' && info.format !== 'jpeg') || rasterBytes(data, info.format, true) !== data
    return info
  }

  clone() { return Object.assign(new Image(this.data), this) }
  raw() {
    this.operation = 'decode'
    return this
  }

  rotate() { return this } // ImageIO applies the EXIF transform before resizing.
  toColourspace(space) {
    if (space !== 'srgb') throw new Error('ImageIO requires sRGB')
    return this
  }

  resize({ width = 0, height = 0, fit = 'inside', withoutEnlargement }) {
    if (!withoutEnlargement || fit !== 'inside' || ![width, height].every(n => Number.isInteger(n) && n >= 0)) {
      throw new Error('Unsupported image resize')
    }
    this.width = width
    this.height = height
    return this
  }

  jpeg({ quality }) {
    this.operation = 'jpeg'
    this.quality = quality
    return this
  }

  png() {
    this.operation = 'png'
    return this
  }

  async toBuffer({ resolveWithObject = false } = {}) {
    const result = await run(this.data, [this.operation, String(this.width ?? 0), String(this.height ?? 0),
      String(this.quality ?? 85)])
    // The store uses raw() solely to validate a full decode. Keep pixels out of the Node process.
    if (this.operation === 'decode') return result.data
    const data = rasterBytes(result.data, this.operation)
    return resolveWithObject ? { data, info: result.info } : data
  }
}

export function image(data) {
  return new Image(data)
}
