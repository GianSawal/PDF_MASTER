/** Pixel comparison of two pages, drawn at the same scale and lined up at their top-left corners. */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { MAX_CANVAS_SIDE, pageCanvas, type Size } from './pdfToImages'

/** Share of the compared area, 0–1. */
export type Region = { x: number; y: number; w: number; h: number }

type Pixels = { data: Uint8ClampedArray; width: number; height: number }

/** Channel difference (of 255) that is ignored: anti-aliasing, JPEG noise. */
const TOLERANCE = 40
const CELL = 8 // px
const JOIN = 2 // cells: changes this close together are one area
const MIN_PIXELS = 4 // smaller specks are ignored; a full stop is about 9

const lum = (d: Uint8ClampedArray, i: number) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000

/** Does the pixel at `i` of `a` fit within the range of the 3 × 3 pixels around the same place in `b`? */
function matches(a: Uint8ClampedArray, b: Uint8ClampedArray, i: number, x: number, y: number, width: number, height: number) {
  for (let c = 0; c < 3; c++) {
    let [lo, hi] = [255, 0]
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++)
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const v = b[(ny * width + nx) * 4 + c]
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    if (a[i + c] < lo - TOLERANCE || a[i + c] > hi + TOLERANCE) return false
  }
  return true
}

/**
 * Changed areas, and a picture of them: the revised page in pale grey, with ink only in the original
 * in orange and ink only in the revised in blue (told apart by colour-blind people too).
 * Shifts of one pixel and slight colour differences are ignored.
 */
export function diffPixels(a: Pixels, b: Pixels): { regions: Region[]; picture: Uint8ClampedArray<ArrayBuffer> } {
  const { width, height } = a
  const [cols, rows] = [Math.ceil(width / CELL), Math.ceil(height / CELL)]
  const cells = new Uint32Array(cols * rows) // changed pixels per cell
  const picture = new Uint8ClampedArray(width * height * 4)
  const [da, db] = [a.data, b.data]
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const same = da[i] === db[i] && da[i + 1] === db[i + 1] && da[i + 2] === db[i + 2]
      picture[i + 3] = 255
      if (same || (matches(da, db, i, x, y, width, height) && matches(db, da, i, x, y, width, height))) {
        picture[i] = picture[i + 1] = picture[i + 2] = 255 - (255 - lum(db, i)) * 0.4
        continue
      }
      cells[Math.floor(y / CELL) * cols + Math.floor(x / CELL)]++
      const [r, g, bl] = lum(da, i) < lum(db, i) ? [194, 65, 12] : [29, 78, 216]
      ;[picture[i], picture[i + 1], picture[i + 2]] = [r, g, bl]
    }

  const regions: Region[] = []
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start]) continue
    let [x0, y0, x1, y1, pixels] = [cols, rows, 0, 0, 0]
    const queue = [start]
    pixels += cells[start]
    cells[start] = 0
    while (queue.length) {
      const cell = queue.pop()!
      const [cx, cy] = [cell % cols, Math.floor(cell / cols)]
      ;[x0, y0, x1, y1] = [Math.min(x0, cx), Math.min(y0, cy), Math.max(x1, cx + 1), Math.max(y1, cy + 1)]
      for (let ny = Math.max(0, cy - JOIN); ny <= Math.min(rows - 1, cy + JOIN); ny++)
        for (let nx = Math.max(0, cx - JOIN); nx <= Math.min(cols - 1, cx + JOIN); nx++) {
          const n = ny * cols + nx
          if (!cells[n]) continue
          pixels += cells[n]
          cells[n] = 0
          queue.push(n)
        }
    }
    if (pixels < MIN_PIXELS) continue
    const [right, bottom] = [Math.min(width, x1 * CELL), Math.min(height, y1 * CELL)]
    regions.push({ x: (x0 * CELL) / width, y: (y0 * CELL) / height, w: (right - x0 * CELL) / width, h: (bottom - y0 * CELL) / height })
  }
  return { regions, picture }
}

export type PageView = { canvas: HTMLCanvasElement; /** As displayed, in points. */ size: Size; rotation: number }
export type Pair = {
  original: PageView | null
  revised: PageView | null
  /** The area both pages fit in, in points. */
  area: Size
  /** Null when only one file has this page. */
  diff: { canvas: HTMLCanvasElement; regions: Region[] } | null
}

/** 2 = 144 DPI, sharp up to 200% zoom. Lowered for very large pages: five copies of the area are in memory at once. */
const scaleFor = ({ width, height }: Size) => Math.min(2, Math.sqrt(8_000_000 / (width * height)), MAX_CANVAS_SIDE / Math.max(width, height))

/** Frees the bitmaps now instead of at garbage collection. */
export const freePair = (p: Pair) => [p.original?.canvas, p.revised?.canvas, p.diff?.canvas].forEach((c) => c && (c.width = c.height = 0))

/** Draws and compares page `index` of both files. Rejects when aborted. */
export async function comparePair(original: PDFDocumentProxy, revised: PDFDocumentProxy, index: number, signal: AbortSignal): Promise<Pair> {
  const pages = await Promise.all([original, revised].map((pdf) => (index < pdf.numPages ? pdf.getPage(index + 1) : null)))
  const sizes = pages.map((p) => p?.getViewport({ scale: 1 }) ?? { width: 0, height: 0 })
  const area = { width: Math.max(...sizes.map((s) => s.width)), height: Math.max(...sizes.map((s) => s.height)) }
  const scale = scaleFor(area)
  const views: (PageView | null)[] = []
  const pair = (): Pair => ({ original: views[0] ?? null, revised: views[1] ?? null, area, diff: null })
  try {
    for (const [i, page] of pages.entries()) {
      const { width, height } = sizes[i]
      views.push(page && { canvas: await pageCanvas(page, { width: Math.round(width * scale), height: Math.round(height * scale) }, scale, signal), size: { width, height }, rotation: page.rotate })
    }
    await new Promise((r) => setTimeout(r)) // lets the page react (and cancel) before the pixel work
    signal.throwIfAborted()
    const [a, b] = views
    if (!a || !b) return pair()
    const [width, height] = [Math.max(a.canvas.width, b.canvas.width), Math.max(a.canvas.height, b.canvas.height)]
    const read = ({ canvas }: PageView): Pixels => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
      // Outside a smaller page the pixels are transparent: count them as white paper.
      if (canvas.width < width || canvas.height < height) for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data.fill(255, i, i + 4)
      return { data, width, height }
    }
    const { regions, picture } = diffPixels(read(a), read(b))
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    canvas.getContext('2d')!.putImageData(new ImageData(picture, width, height), 0, 0)
    return { ...pair(), diff: { canvas, regions } }
  } catch (e) {
    freePair(pair())
    throw e
  }
}
