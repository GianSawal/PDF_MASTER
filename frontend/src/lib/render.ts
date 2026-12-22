import type { PDFDocumentProxy } from 'pdfjs-dist'
import { pdfjs } from './pdfjs'

// Limits concurrent page renders so a long thumbnail list doesn't swamp the worker or memory.
const MAX_ACTIVE = 3
const MAX_CANVAS_PIXELS = 16_000_000 // stays under browser canvas limits
let active = 0
const waiting: (() => void)[] = []

async function acquire() {
  if (active < MAX_ACTIVE) active++
  else await new Promise<void>((resolve) => waiting.push(resolve)) // slot handed over by release()
}
function release() {
  const next = waiting.shift()
  if (next) next()
  else active--
}

export type Fit = { scale: number } | { width: number; height?: number }

/**
 * Renders one page into a new canvas. Returns null if aborted.
 * `rotation` is added to the page's own rotation, matching exportPdf.
 */
export async function renderPage(
  pdf: PDFDocumentProxy,
  index: number,
  rotation: number,
  fit: Fit,
  signal: AbortSignal,
): Promise<HTMLCanvasElement | null> {
  await acquire()
  try {
    if (signal.aborted) return null
    const page = await pdf.getPage(index + 1)
    const angle = (page.rotate + rotation) % 360
    const base = page.getViewport({ scale: 1, rotation: angle })
    const scale =
      'scale' in fit ? fit.scale : Math.min(fit.width / base.width, fit.height ? fit.height / base.height : Infinity)
    let ratio = window.devicePixelRatio || 1
    const pixels = base.width * base.height * (scale * ratio) ** 2
    if (pixels > MAX_CANVAS_PIXELS) ratio *= Math.sqrt(MAX_CANVAS_PIXELS / pixels)
    const viewport = page.getViewport({ scale: scale * ratio, rotation: angle })

    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    // Exact CSS size (not rounded) so overlays positioned with geometry.ts line up with the drawn page.
    canvas.style.width = `${base.width * scale}px`
    canvas.style.height = `${base.height * scale}px`
    const task = page.render({ canvas, viewport })
    const cancel = () => task.cancel()
    signal.addEventListener('abort', cancel)
    try {
      await task.promise
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    return canvas
  } catch (e) {
    if (e instanceof pdfjs.RenderingCancelledException) return null
    throw e
  } finally {
    release()
  }
}
