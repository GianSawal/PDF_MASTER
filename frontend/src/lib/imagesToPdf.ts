import { concatTransformationMatrix, drawObject, PDFDocument, popGraphicsState, pushGraphicsState } from 'pdf-lib'
import type { PageImage } from './pageImage'

export type PageSize = 'a4' | 'letter' | 'fit'
export type Orientation = 'auto' | 'portrait' | 'landscape'
export type Margin = 'none' | 'small' | 'large'
export type LayoutOptions = { size: PageSize; orientation: Orientation; margin: Margin }

/** Portrait width × height in points. */
export const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const
/** 0, ¼ inch, ½ inch. */
export const MARGINS: Record<Margin, number> = { none: 0, small: 18, large: 36 }
// ponytail: "Fit" pages are as long as A4's long side, so they print sensibly. Use pixel size × 0.75 if someone needs 1:1 at 96 DPI.
const FIT_LONG_SIDE = PAPER.a4[1]

export type Rect = { x: number; y: number; width: number; height: number }

/**
 * Page size and image placement, in PDF points, for one image. The image keeps its aspect ratio,
 * is scaled to fill the area inside the margins, and is centred (so the bottom-left origin doesn't matter).
 * Used by both the preview and the export.
 */
export function layoutImage(w: number, h: number, { size, orientation, margin }: LayoutOptions): { page: { width: number; height: number }; image: Rect } {
  const m = MARGINS[margin]
  let pw: number, ph: number
  if (size === 'fit') {
    // The page takes the image's shape; orientation follows the image.
    const inner = FIT_LONG_SIDE - 2 * m
    const s = inner / Math.max(w, h)
    ;[pw, ph] = [w * s + 2 * m, h * s + 2 * m]
  } else {
    ;[pw, ph] = PAPER[size]
    const landscape = orientation === 'auto' ? w > h : orientation === 'landscape'
    if (landscape) [pw, ph] = [ph, pw]
  }
  const s = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h)
  const [iw, ih] = [w * s, h * s]
  return { page: { width: pw, height: ph }, image: { x: (pw - iw) / 2, y: (ph - ih) / 2, width: iw, height: ih } }
}

/** One page per image, in the given order. */
export async function imagesToPdf(
  images: PageImage[],
  options: LayoutOptions,
  signal?: AbortSignal,
  progress?: (text: string) => void,
): Promise<Uint8Array> {
  if (!images.length) throw new Error('Add at least one image.')
  const doc = await PDFDocument.create()
  for (const [i, img] of images.entries()) {
    if (signal?.aborted) throw new Error('Cancelled')
    progress?.(`Adding image ${i + 1} of ${images.length}…`)
    const { page: size, image: at } = layoutImage(img.width, img.height, options)
    const page = doc.addPage([size.width, size.height])
    if (img.kind === 'jpeg') {
      page.drawImage(await doc.embedJpg(img.bytes), at)
      continue
    }
    // Already compressed the way PDF stores images (see packPixels), so it goes in unchanged.
    const stream = doc.context.stream(img.bytes, {
      Type: 'XObject', Subtype: 'Image', Width: img.width, Height: img.height, ColorSpace: img.kind === 'gray' ? 'DeviceGray' : 'DeviceRGB', BitsPerComponent: 8,
      Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: img.kind === 'gray' ? 1 : 3, BitsPerComponent: 8, Columns: img.width },
    })
    const name = page.node.newXObject('Image', doc.context.register(stream))
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(at.width, 0, 0, at.height, at.x, at.y), drawObject(name), popGraphicsState())
  }
  const bytes = await doc.save()
  const check = await PDFDocument.load(bytes)
  if (check.getPageCount() !== images.length) throw new Error('The new PDF failed a final check. Try again.')
  return bytes
}
