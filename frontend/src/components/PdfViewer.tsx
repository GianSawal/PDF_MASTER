import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { renderPage } from '../lib/render'

export type ViewerPage = { pdf: PDFDocumentProxy; index: number; rotation: number }

type Props = {
  pages: ViewerPage[]
  current: number
  onCurrentChange: (i: number) => void
  /** Drawn over the current page, in a box exactly the size of the displayed page. */
  overlay?: ReactNode
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]

/** Single-page preview with page navigation, zoom, and fit-to-page. */
export function PdfViewer({ pages, current, onCurrentChange, overlay }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [error, setError] = useState(false)
  const [drawn, setDrawn] = useState(-1) // page on the canvas; hides the overlay until its own page shows
  const page = pages[current]
  // Depend on values, not the page object, so parent re-renders don't trigger a re-render of the canvas.
  const pdf = page?.pdf
  const index = page?.index ?? 0
  const rotation = page?.rotation ?? 0

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStageSize({ width: e.contentRect.width, height: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!pdf || !stageSize.width) return
    const ac = new AbortController()
    const pad = 32
    const fit = zoom === 'fit' ? { width: stageSize.width - pad, height: stageSize.height - pad } : { scale: zoom }
    renderPage(pdf, index, rotation, fit, ac.signal)
      .then((canvas) => {
        if (!canvas) return
        canvasHost.current?.replaceChildren(canvas)
        setDrawn(current)
        setError(false)
      })
      .catch(() => setError(true))
    return () => ac.abort()
  }, [pdf, index, rotation, zoom, stageSize, current])

  if (!page) return null
  const step = (dir: 1 | -1) => {
    const cur = zoom === 'fit' ? 1 : zoom
    const next = dir > 0 ? ZOOMS.find((z) => z > cur) : [...ZOOMS].reverse().find((z) => z < cur)
    if (next) setZoom(next)
  }
  const btn = 'rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent'

  return (
    <div className="flex h-full min-h-0 flex-col rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-2 py-1.5">
        <button type="button" className={btn} onClick={() => onCurrentChange(current - 1)} disabled={current === 0} aria-label="Previous page">
          ‹
        </button>
        <label className="flex items-center gap-1 text-sm text-slate-600">
          <span className="sr-only">Page number</span>
          <input
            key={current}
            type="number"
            min={1}
            max={pages.length}
            defaultValue={current + 1}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const n = Number(e.currentTarget.value)
              if (n >= 1 && n <= pages.length) onCurrentChange(n - 1)
            }}
            className="w-14 rounded border border-slate-300 px-1.5 py-1 text-center"
          />
          of {pages.length}
        </label>
        <button type="button" className={btn} onClick={() => onCurrentChange(current + 1)} disabled={current >= pages.length - 1} aria-label="Next page">
          ›
        </button>
        <span className="mx-1 h-5 w-px bg-slate-200" />
        <button type="button" className={btn} onClick={() => step(-1)} disabled={zoom !== 'fit' && zoom <= ZOOMS[0]} aria-label="Zoom out">
          −
        </button>
        <span className="w-12 text-center text-sm text-slate-600" aria-live="polite">
          {zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`}
        </span>
        <button type="button" className={btn} onClick={() => step(1)} disabled={zoom !== 'fit' && zoom >= ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in">
          +
        </button>
        {zoom !== 'fit' && (
          <button type="button" className={btn} onClick={() => setZoom('fit')} aria-label="Fit to page">
            Fit page
          </button>
        )}
      </div>
      <div ref={stage} className="relative min-h-[50vh] flex-1 overflow-auto bg-slate-100">
        <div className="flex min-h-full min-w-fit items-center justify-center p-4">
          <div className="relative shrink-0">
            <div
              ref={canvasHost}
              role="img"
              aria-label={`Preview of page ${current + 1}`}
              data-drawn={drawn + 1}
              className="[&>canvas]:block [&>canvas]:bg-white [&>canvas]:shadow"
            />
            {overlay && drawn === current && <div className="pointer-events-none absolute inset-0 overflow-hidden">{overlay}</div>}
          </div>
        </div>
        {error && <p className="absolute inset-x-0 top-4 text-center text-sm text-red-700">This page couldn't be previewed.</p>}
      </div>
    </div>
  )
}
