import { Zip, ZipDeflate } from 'fflate'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

export type ImageFormat = 'png' | 'jpeg'
export type ImageOptions = { format: ImageFormat; dpi: number; /** JPEG only, 1–100 */ quality: number }
export type Size = { width: number; height: number }

/** Largest image made from one page. Phone browsers fail above about 16.7 megapixels. */
export const MAX_PIXELS = 16_000_000
export const MAX_CANVAS_SIDE = 16_384
/** Stop before the download gets too big for the browser to hold. */
export const MAX_TOTAL_BYTES = 1024 ** 3

/** Pixel size of a page (given in points) at the chosen DPI, lowered only if the page would exceed the limits. */
export function imageSizeFor(page: Size, dpi: number): Size & { dpi: number; reduced: boolean } {
  const limit = 72 * Math.min(Math.sqrt(MAX_PIXELS / (page.width * page.height)), MAX_CANVAS_SIDE / Math.max(page.width, page.height))
  const used = Math.min(dpi, limit)
  const px = (pt: number) => Math.max(1, Math.round((pt * used) / 72))
  return { width: px(page.width), height: px(page.height), dpi: used, reduced: used < dpi }
}

/**
 * Memory: one page is held at a time (RGBA canvas plus the encoder's copy).
 * Download: a rough range, because it depends on content; text compresses well, scans and photos don't.
 */
export function estimate(pages: Size[], { format, dpi, quality }: ImageOptions) {
  const pixels = pages.map((p) => imageSizeFor(p, dpi)).map((s) => s.width * s.height)
  const total = pixels.reduce((a, b) => a + b, 0)
  // ponytail: bytes-per-pixel rules of thumb, checked on the fixtures; sample a rendered page if people need a closer figure.
  const [low, high] = format === 'png' ? [0.01, 2.5] : [0.01, 0.4 * 2 ** ((quality - 85) / 12)]
  return { memory: pixels.reduce((a, b) => Math.max(a, b), 0) * 8, low: total * low, high: total * Math.max(high, 0.06) }
}

export const extension = (format: ImageFormat) => (format === 'png' ? 'png' : 'jpg')

/** Page numbers are zero-padded so files sort in page order: page-01 … page-12. */
export const imageName = (base: string, page: number, pageCount: number, format: ImageFormat) =>
  `${base}_page-${String(page).padStart(String(pageCount).length, '0')}.${extension(format)}`

/** Builds a ZIP file by file into Blobs, so finished images don't pile up in memory twice. */
export function zipWriter() {
  const parts: Blob[] = []
  let chunks: Uint8Array[] = []
  let failed: Error | null = null
  const zip = new Zip((err, data) => {
    if (err) failed = err
    else chunks.push(data)
  })
  const flush = () => {
    if (failed) throw failed
    parts.push(new Blob(chunks as BlobPart[]))
    chunks = []
  }
  return {
    add(name: string, data: Uint8Array) {
      // Level 0: images are already compressed. ZipDeflate, not ZipPassThrough: streamed "stored" entries break some unzip tools.
      const entry = new ZipDeflate(name, { level: 0 })
      zip.add(entry)
      entry.push(data, true)
      flush()
    },
    finish() {
      zip.end()
      flush()
      return new Blob(parts, { type: 'application/zip' })
    },
  }
}

/** Draws a page on a new white canvas of exactly this pixel size, as displayed: crop box and rotation applied. */
export async function pageCanvas(page: PDFPageProxy, size: Size, scale: number, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = [size.width, size.height]
  const task = page.render({ canvas, viewport: page.getViewport({ scale }), background: '#fff' })
  const cancel = () => task.cancel()
  signal.addEventListener('abort', cancel)
  try {
    if (signal.aborted) cancel()
    await task.promise
    return canvas
  } catch (e) {
    canvas.width = canvas.height = 0 // frees the bitmap now instead of at garbage collection
    throw e
  } finally {
    signal.removeEventListener('abort', cancel)
    page.cleanup()
  }
}

/** One page (0-based index) as an image file. */
async function pageToImage(pdf: PDFDocumentProxy, index: number, o: ImageOptions, signal: AbortSignal): Promise<Blob> {
  const page = await pdf.getPage(index + 1)
  const size = imageSizeFor(page.getViewport({ scale: 1 }), o.dpi)
  const canvas = await pageCanvas(page, size, size.dpi / 72, signal)
  try {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, `image/${o.format}`, o.quality / 100))
    if (!blob) throw new Error(`Page ${index + 1} couldn't be saved as an image. Try a lower resolution.`)
    return blob
  } finally {
    canvas.width = canvas.height = 0
  }
}

/** Saves the pages (1-based) as one image, or a ZIP when there are several. */
export async function pdfToImages(
  pdf: PDFDocumentProxy,
  pages: number[],
  base: string,
  options: ImageOptions,
  signal: AbortSignal,
  progress: (text: string) => void,
): Promise<{ name: string; data: Blob; type: string }> {
  if (!pages.length) throw new Error('Choose at least one page.')
  const name = (p: number) => imageName(base, p, pdf.numPages, options.format)
  const zip = zipWriter()
  let total = 0
  for (const [i, p] of pages.entries()) {
    if (signal.aborted) throw new Error('Cancelled')
    progress(`Saving page ${i + 1} of ${pages.length}…`)
    const blob = await pageToImage(pdf, p - 1, options, signal)
    if (pages.length === 1) return { name: name(p), data: blob, type: blob.type }
    total += blob.size
    if (total > MAX_TOTAL_BYTES) throw new Error(`These images are larger than 1 GB in total (reached at page ${p}). Choose fewer pages, a lower resolution, or JPG.`)
    zip.add(name(p), new Uint8Array(await blob.arrayBuffer()))
  }
  return { name: `${base}_images.zip`, data: zip.finish(), type: 'application/zip' }
}
