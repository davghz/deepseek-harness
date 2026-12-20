/** Exercise the packaged ImageIO helper through the durable attachment store. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const lib = join(dirname(process.execPath), 'node_modules/@deepseek-ai/dsh-attachment-local/lib')
const { image } = await import(pathToFileURL(join(lib, 'image.mjs')))
const { prepareImageFile, saveImageFile, readImageFile, readRequestImageFile } =
  await import(pathToFileURL(join(lib, 'index.js')))

// Two identical rows of four RGBA pixels. The left half is red and the right is transparent.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAFElEQVR4nGP4z8DwH4TBCEqhCAAA2UgL9SrSBjAAAAAASUVORK5CYII=', 'base64')
const input = { data: png, mediaType: 'image/png' }
const limits = { maxImageBytes: 8192, maxImagePixels: 8, maxImageDimension: 4 }
const normalization = { maxBytes: 8192, maxPixels: 8, maxDimension: 4 }
const home = await mkdtemp(join(tmpdir(), 'dsh-image-'))
const root = join(home, 'attachments', 'v1')
try {
  const ref = await saveImageFile(root, input, limits, normalization)
  assert.deepEqual([ref.mediaType, ref.width, ref.height], ['image/png', 4, 2])
  const stored = await readImageFile(root, ref)
  const target = { width: 2, height: 1, maxImageBytes: 8192, imageTargetBytes: 4096 }
  const policy = { minShrinkFactor: 1.1, byteHeadroom: 0.95 }
  const resized = await readRequestImageFile(root, stored, target, policy)
  assert.deepEqual([resized.mediaType, resized.width, resized.height, resized.hasAlpha], ['image/png', 2, 1, true])
  const cached = await readRequestImageFile(root, stored, target, policy)
  assert.equal(cached.variantId, resized.variantId)
  assert.deepEqual(cached.data, resized.data)
  const larger = await readRequestImageFile(root, stored, { ...target, width: 8, height: 4 }, policy)
  assert.deepEqual(larger.data, stored.data)
  assert.notEqual(larger.variantId, resized.variantId)

  const jpeg = await image(png).jpeg({ quality: 85 }).toBuffer()
  // APP1 with a single little-endian TIFF entry setting orientation 6 (90° clockwise).
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
  const oriented = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])
  assert.equal((await image(oriented).metadata()).orientation, 6)
  const rotated = await prepareImageFile({ data: oriented, mediaType: 'image/jpeg' }, limits, normalization)
  assert.deepEqual([rotated.ref.mediaType, rotated.ref.width, rotated.ref.height], ['image/jpeg', 2, 4])
  const info = await image(rotated.data).metadata()
  assert.deepEqual([info.width, info.height, info.orientation, info.hasProfile], [2, 4, undefined, false])

  await assert.rejects(prepareImageFile(input, { ...limits, maxImagePixels: 7 }, normalization),
    { code: 'IMAGE_TOO_MANY_PIXELS' })
  await assert.rejects(prepareImageFile(input, { ...limits, maxImageBytes: png.length - 1 }, normalization),
    { code: 'IMAGE_TOO_LARGE' })
  await assert.rejects(prepareImageFile({ ...input, mediaType: 'image/jpeg' }, limits, normalization),
    { code: 'IMAGE_TYPE_MISMATCH' })
  for (const { data, mediaType } of [input, { data: jpeg, mediaType: 'image/jpeg' }]) {
    await assert.rejects(prepareImageFile({ data: data.subarray(0, -1), mediaType }, limits, normalization),
      { code: 'INVALID_IMAGE' })
  }
  console.log('PASS  ImageIO alpha, resize, cache, JPEG orientation, metadata removal and admission limits')
} finally {
  await rm(home, { recursive: true, force: true })
}
