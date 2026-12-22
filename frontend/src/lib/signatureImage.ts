/**
 * Browser-only signature image helpers (canvas). Everything stays in memory: nothing is written to
 * browser storage, and the bytes are dropped with the component state when the user leaves the tool.
 */
import { checkUpload, MAX_IMAGE_SIDE, smoothPath, strokeBounds, type ImageType, type Stroke } from './signature'

export type SignatureImage = { bytes: Uint8Array; width: number; height: number; type: ImageType }

export async function encodeCanvas(canvas: HTMLCanvasElement, type: ImageType): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, `image/${type}`, 0.92))
  if (!blob) throw new Error("The image couldn't be created. Try again.")
  return new Uint8Array(await blob.arrayBuffer())
}

/** Pen width in pad pixels. */
export const PEN_WIDTH = 2.6

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], color: string, width = PEN_WIDTH) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const s of strokes) ctx.stroke(new Path2D(smoothPath(s)))
}

/**
 * The drawing as a transparent PNG, cropped to the ink and rendered at 4× the pad size
 * (capped at MAX_IMAGE_SIDE), so it stays sharp when printed.
 */
export async function renderDrawing(strokes: Stroke[], color: string): Promise<SignatureImage> {
  const b = strokeBounds(strokes, PEN_WIDTH)
  if (!b) throw new Error('Draw your signature first.')
  const scale = Math.min(4, MAX_IMAGE_SIDE / Math.max(b.width, b.height))
  const c = document.createElement('canvas')
  ;[c.width, c.height] = [Math.max(1, Math.ceil(b.width * scale)), Math.max(1, Math.ceil(b.height * scale))]
  const ctx = c.getContext('2d')!
  ctx.setTransform(scale, 0, 0, scale, -b.x * scale, -b.y * scale)
  drawStrokes(ctx, strokes, color)
  return { bytes: await encodeCanvas(c, 'png'), width: c.width, height: c.height, type: 'png' }
}

/**
 * Checks an uploaded PNG/JPG by content and size, then draws it on a canvas: the browser applies the
 * photo's orientation (EXIF), and images larger than `maxSide` are scaled down.
 */
export async function uploadToCanvas(file: Blob, maxSide: number, whiteBackground = false): Promise<{ canvas: HTMLCanvasElement; type: ImageType }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const check = checkUpload(bytes)
  if (!check.ok) throw new Error(check.message)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: `image/${check.type}` }))
  } catch {
    throw new Error("This image couldn't be read. It may be damaged; try saving it again.")
  }
  try {
    const s = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    ;[canvas.width, canvas.height] = [Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s))]
    const ctx = canvas.getContext('2d')!
    if (whiteBackground || check.type === 'jpeg') {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return { canvas, type: check.type }
  } finally {
    bitmap.close()
  }
}

/** An uploaded signature or logo, re-encoded so metadata such as location is dropped. PNG transparency is kept; JPG has none. */
export async function readUpload(file: Blob): Promise<SignatureImage> {
  const { canvas: c, type } = await uploadToCanvas(file, MAX_IMAGE_SIDE)
  return { bytes: await encodeCanvas(c, type), width: c.width, height: c.height, type }
}
