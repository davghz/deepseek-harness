/** Keep the attachment store's validation, resize policy, quality ladder and cache. */
import { renameSync } from 'node:fs'
import { join } from 'node:path'

export function patchImages(root, modules, rewrite, replace, section) {
  const lib = 'dsh-attachment-local/lib'
  renameSync(join(root, 'image.mjs'), join(modules, lib, 'image.mjs'))
  rewrite(lib + '/index.js', src => {
    src = replace(src, 'const requireSharp = createLazyRequire("sharp", import.meta.url);',
      'function requireSharp() { return imageIO; }')
    src = section(src, 'mediaType === "image/webp" ? pipeline.webp(', ' : pipeline.jpeg({ quality })',
      'mediaType === "image/png" ? pipeline.png()')
    src = replace(src, 'const mediaType = hasAlpha ? "image/webp" : "image/jpeg";',
      'if (hasAlpha) return [() => encode(prepared.clone(), "image/png")];\n\tconst mediaType = "image/jpeg";')
    src = replace(src, '"request-image-v7"', '"request-image-v7-ios-imageio-1"')
    src = section(src, 'webpQualities: IMAGE_ENCODING_QUALITIES,', 'jpegQualities: IMAGE_ENCODING_QUALITIES,', '')
    src = replace(src, '"alpha:webp"', '"alpha:png"')
    return "import { image as imageIO } from './image.mjs'\n" + src
  })
}
