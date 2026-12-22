/**
 * Signature content: drawn strokes, typed names, uploaded images. Pure helpers (no DOM),
 * so they can be unit-tested; the browser-only parts are in signatureImage.ts.
 */
import { textWidthFor, type RGB, type TextArt } from './marks'

export type Point = { x: number; y: number }
export type Stroke = Point[]

export const INKS: { id: string; name: string; rgb: RGB; css: string }[] = [
  { id: 'black', name: 'Black', rgb: [0.07, 0.09, 0.15], css: 'rgb(18 23 38)' },
  { id: 'blue', name: 'Blue', rgb: [0.08, 0.2, 0.6], css: 'rgb(20 51 153)' },
]

/** Uploads larger than this are refused before decoding. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
/** Refused before decoding, so a small file can't expand into a huge bitmap. */
export const MAX_UPLOAD_PIXELS = 40_000_000
/** Uploads are scaled down to this long side; plenty for a signature on paper. */
export const MAX_IMAGE_SIDE = 2000
export const MAX_NAME_LENGTH = 60

/** Largest box a new signature gets, in points (about 6 × 2 cm). */
const DEFAULT_BOX = { w: 170, h: 56 }

/**
 * Smooth SVG path through the points: quadratic curves between midpoints, with the points as
 * control points. A single point becomes a dot (a zero-length line, drawn with round caps).
 */
export function smoothPath(points: Point[]): string {
  const f = (n: number) => Math.round(n * 100) / 100
  if (!points.length) return ''
  const [p0] = points
  if (points.length === 1) return `M${f(p0.x)} ${f(p0.y)}L${f(p0.x + 0.01)} ${f(p0.y)}`
  if (points.length === 2) return `M${f(p0.x)} ${f(p0.y)}L${f(points[1].x)} ${f(points[1].y)}`
  let d = `M${f(p0.x)} ${f(p0.y)}`
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q] = [points[i], points[i + 1]]
    d += `Q${f(p.x)} ${f(p.y)} ${f((p.x + q.x) / 2)} ${f((p.y + q.y) / 2)}`
  }
  const last = points[points.length - 1]
  return `${d}L${f(last.x)} ${f(last.y)}`
}

/** Adds a pointer sample to a stroke, skipping jitter closer than `min` px to the previous point. */
export function addPoint(stroke: Stroke, p: Point, min = 1.5): Stroke {
  const last = stroke[stroke.length - 1]
  if (last && Math.hypot(p.x - last.x, p.y - last.y) < min) return stroke
  return [...stroke, p]
}

/** Bounding box of all strokes, grown by `pad` (e.g. half the pen width). Null when nothing is drawn. */
export function strokeBounds(strokes: Stroke[], pad: number) {
  const pts = strokes.flat()
  if (!pts.length) return null
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const [x0, y0] = [Math.min(...xs) - pad, Math.min(...ys) - pad]
  return { x: x0, y: y0, width: Math.max(...xs) + pad - x0, height: Math.max(...ys) + pad - y0 }
}

export type ImageType = 'png' | 'jpeg'

/** Image type from the file's content (not its name or MIME type). */
export function sniffImage(b: Uint8Array): ImageType | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  return null
}

/** Pixel size from the PNG IHDR or JPEG SOF header, without decoding. Null if not found. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const type = sniffImage(b)
  const u16 = (i: number) => (b[i] << 8) | b[i + 1]
  if (type === 'png') {
    if (String.fromCharCode(...b.subarray(12, 16)) !== 'IHDR') return null
    const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
    return { width: u32(16), height: u32(20) }
  }
  if (type === 'jpeg') {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const m = b[i + 1]
      if (m === 0xff) {
        i++ // fill byte
        continue
      }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
        i += 2 // markers without a length
        continue
      }
      // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: u16(i + 5), width: u16(i + 7) }
      i += 2 + u16(i + 2)
    }
  }
  return null
}

/** Checks an uploaded signature image before it is decoded. Returns its type and size, or a message for the user. */
export function checkUpload(b: Uint8Array): { ok: true; type: ImageType; width: number; height: number } | { ok: false; message: string } {
  if (b.length > MAX_UPLOAD_BYTES) return { ok: false, message: `This image is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB. Use a smaller PNG or JPG.` }
  const type = sniffImage(b)
  if (!type) return { ok: false, message: "This file isn't a PNG or JPG image. Choose a PNG or JPG file." }
  const size = imageSize(b)
  if (!size || !size.width || !size.height) return { ok: false, message: "This image couldn't be read. It may be damaged; try saving it again." }
  if (size.width * size.height > MAX_UPLOAD_PIXELS) return { ok: false, message: 'This image has too many pixels. Use a smaller image (under 40 megapixels).' }
  return { ok: true, type, ...size }
}

/** Default mark size for an image: its aspect ratio, fitted into the default box. */
export function imageBox(width: number, height: number) {
  const s = Math.min(DEFAULT_BOX.w / width, DEFAULT_BOX.h / height)
  return { w: width * s, h: height * s }
}

/** Default mark size for a typed signature: as wide as the name needs at the default height, at most the default width × 1.5. */
export function textBox(art: TextArt) {
  const h = DEFAULT_BOX.h
  const w = textWidthFor(art, h)
  if (w <= DEFAULT_BOX.w * 1.5) return { w, h }
  const s = (DEFAULT_BOX.w * 1.5) / w
  return { w: w * s, h: h * s }
}
