/** Images for "Images to PDF": decoded by the browser and stored ready to go into the PDF as they are. */
import { uploadToCanvas, encodeCanvas } from './signatureImage'

export type PageImage = { width: number; height: number; bytes: Uint8Array; /** jpeg: a JPEG file. rgb, gray: see packPixels. */ kind: 'jpeg' | 'rgb' | 'gray' }

/** Long side images are scaled down to: about 340 DPI on A4, plenty for print. */
const MAX_SIDE = 4000

/**
 * RGBA pixels → what a PDF image stream holds: RGB rows (one grey channel if there is no colour, as
 * in most scans) with PNG "Up" filtering, zlib-compressed. Lossless. Uses the browser's own
 * compressor, off the main thread; pdf-lib's PNG embedding takes seconds per scanned page and freezes the UI.
 */
export async function packPixels(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Promise<{ kind: 'rgb' | 'gray'; bytes: Uint8Array }> {
  let gray = true
  for (let i = 0; gray && i < rgba.length; i += 4) gray = rgba[i] === rgba[i + 1] && rgba[i] === rgba[i + 2]
  const channels = gray ? 1 : 3
  const out = new Uint8Array((width * channels + 1) * height)
  for (let y = 0, i = 0, o = 0; y < height; y++) {
    out[o++] = 2 // "Up": each byte minus the one above
    for (let x = 0; x < width; x++, i += 4)
      for (let c = 0; c < channels; c++) out[o++] = rgba[i + c] - (y ? rgba[i + c - width * 4] : 0)
  }
  const zlib = new Blob([out]).stream().pipeThrough(new CompressionStream('deflate'))
  return { kind: gray ? 'gray' : 'rgb', bytes: new Uint8Array(await new Response(zlib).arrayBuffer()) }
}

/**
 * Checks and reads a PNG/JPG: orientation (EXIF) applied, metadata dropped, transparency shown on
 * white like the page. PNG stays lossless.
 */
export async function readPageImage(file: Blob): Promise<PageImage> {
  const { canvas, type } = await uploadToCanvas(file, MAX_SIDE, true)
  const { width, height } = canvas
  try {
    if (type === 'jpeg') return { width, height, kind: 'jpeg', bytes: await encodeCanvas(canvas, 'jpeg') }
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
    return { width, height, ...(await packPixels(data, width, height)) }
  } finally {
    canvas.width = canvas.height = 0 // frees the bitmap now
  }
}
