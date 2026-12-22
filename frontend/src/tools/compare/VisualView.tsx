import { useEffect, useRef, useState, type ReactNode, type UIEvent } from 'react'
import { Choice } from '../../components/Choice'
import { comparePair, freePair, type PageView, type Pair } from '../../lib/compareVisual'
import type { PdfSource } from '../../lib/loadPdf'

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3]
const MODES = [
  { id: 'side' as const, label: 'Side by side' },
  { id: 'diff' as const, label: 'Differences' },
]
const BUTTON = 'rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent'

type State = { key: string; result: Pair | 'error' | 'cancelled' }

/** Both files' pages as pictures. One page pair is drawn and kept at a time. */
export function VisualView({ original, revised, page, onPage }: { original: PdfSource; revised: PdfSource; page: number; onPage: (p: number) => void }) {
  const [mode, setMode] = useState<'side' | 'diff'>('side')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<State | null>(null)
  const abort = useRef<AbortController | null>(null)
  const boxes = useRef<(HTMLDivElement | null)[]>([])
  const total = Math.max(original.pageCount, revised.pageCount)
  const key = `${page}|${attempt}`

  useEffect(() => {
    const ac = new AbortController()
    abort.current = ac
    let pair: Pair | null = null
    comparePair(original.pdf, revised.pdf, page, ac.signal).then(
      (p) => {
        if (ac.signal.aborted) return freePair(p)
        pair = p
        setState({ key, result: p })
      },
      () => !ac.signal.aborted && setState({ key, result: 'error' }),
    )
    return () => {
      ac.abort()
      if (pair) freePair(pair)
    }
  }, [original.pdf, revised.pdf, page, key])

  const result = state?.key === key ? state.result : null
  const pair = result && typeof result === 'object' ? result : null
  const n = pair?.diff?.regions.length ?? 0
  const status = !result ? '' : pair ? (pair.diff ? `${n ? `${n} changed ${n === 1 ? 'area' : 'areas'}` : 'No visible differences'} on page ${page + 1}` : `Page ${page + 1} is in one file only`) : ''

  const step = (dir: 1 | -1) => {
    const cur = zoom === 'fit' ? 1 : zoom
    const next = dir > 0 ? ZOOMS.find((z) => z > cur) : ZOOMS.findLast((z) => z < cur)
    if (next) setZoom(next)
  }
  // Both boxes hold an area of the same size, so the same scroll position shows the same place.
  const sync = (e: UIEvent<HTMLDivElement>) => {
    const { scrollLeft, scrollTop } = e.currentTarget
    for (const el of boxes.current) {
      if (!el || el === e.currentTarget) continue
      if (Math.abs(el.scrollLeft - scrollLeft) > 1) el.scrollLeft = scrollLeft
      if (Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop
    }
  }
  const pct = (v: number) => `${v * 100}%`
  const marks = pair?.diff?.regions.map((r, i) => (
    <div key={i} data-region className="pointer-events-none absolute rounded-xs outline-2 outline-offset-1 outline-fuchsia-700" style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }} />
  ))
  const scroller = (slot: number, label: string, tall: boolean, children: ReactNode) =>
    pair && (
      <div
        ref={(el) => {
          boxes.current[slot] = el
        }}
        onScroll={sync}
        tabIndex={0}
        role="region"
        aria-label={label}
        className={`overflow-auto border border-slate-200 bg-slate-200 max-h-(--tall) ${tall ? '[--tall:75vh]' : '[--tall:45vh] sm:[--tall:75vh]'}`}
      >
        {/* Fit: the whole page is visible, so no outlined area is missed. */}
        <div className="relative mx-auto overflow-hidden" style={{ width: zoom === 'fit' ? `min(100%, (var(--tall) - 2px) * ${pair.area.width / pair.area.height})` : pair.area.width * zoom, aspectRatio: `${pair.area.width} / ${pair.area.height}` }}>
          {children}
        </div>
      </div>
    )
  const side = (slot: number, name: string, view: PageView | null) =>
    pair && (
      <div className="min-w-0">
        <h3 className="mb-1 text-sm font-semibold text-slate-900">{name}</h3>
        {view ? (
          scroller(
            slot,
            `${name}, page ${page + 1}`,
            false,
            <>
              <Picture canvas={view.canvas} label={`${name}, page ${page + 1}`} style={{ width: pct(view.size.width / pair.area.width) }} />
              {marks}
            </>,
          )
        ) : (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            The {name} has no page {page + 1}.
          </p>
        )}
      </div>
    )

  return (
    <section aria-label="Visual comparison" className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4">
      <Choice legend="Show" name="visual-mode" choices={MODES} value={mode} onChange={setMode} />
      <div className="flex flex-wrap items-center gap-1 border-y border-slate-200 py-1.5">
        <button type="button" className={BUTTON} onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page">
          ‹
        </button>
        <label className="flex items-center gap-1 text-sm text-slate-700">
          <span className="sr-only">Page number</span>
          <input
            key={page}
            type="number"
            min={1}
            max={total}
            defaultValue={page + 1}
            onKeyDown={(e) => {
              const p = Number(e.currentTarget.value)
              if (e.key === 'Enter' && Number.isInteger(p) && p >= 1 && p <= total) onPage(p - 1)
            }}
            className="w-16 rounded border border-slate-300 px-1.5 py-1 text-center"
          />
          of {total}
        </label>
        <button type="button" className={BUTTON} onClick={() => onPage(page + 1)} disabled={page >= total - 1} aria-label="Next page">
          ›
        </button>
        <span className="mx-1 h-5 w-px bg-slate-200" />
        <button type="button" className={BUTTON} onClick={() => step(-1)} disabled={zoom === ZOOMS[0]} aria-label="Zoom out">
          −
        </button>
        <span className="w-12 text-center text-sm text-slate-700" aria-live="polite">
          {zoom === 'fit' ? 'Fit' : `${zoom * 100}%`}
        </span>
        <button type="button" className={BUTTON} onClick={() => step(1)} disabled={zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Zoom in">
          +
        </button>
        {zoom !== 'fit' && (
          <button type="button" className={BUTTON} onClick={() => setZoom('fit')}>
            Fit page
          </button>
        )}
      </div>

      <p role="status" className="font-medium text-slate-900 empty:hidden">
        {status}
      </p>
      {!result && (
        <div className="flex items-center gap-3 text-slate-700">
          <span className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-accent" aria-hidden="true" />
          <span>Drawing page {page + 1}…</span>
          <button
            type="button"
            onClick={() => {
              abort.current?.abort()
              setState({ key, result: 'cancelled' })
            }}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50"
          >
            Cancel
          </button>
        </div>
      )}
      {(result === 'error' || result === 'cancelled') && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {result === 'error' ? `Page ${page + 1} couldn't be drawn.` : `Stopped drawing page ${page + 1}.`}
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className="font-medium underline">
            Try again
          </button>
        </div>
      )}

      {pair && (
        <>
          <SizeNote pair={pair} />
          {mode === 'side' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {side(0, 'Original', pair.original)}
              {side(1, 'Revised', pair.revised)}
            </div>
          ) : pair.diff ? (
            <div>
              <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
                <Key color="bg-[#c2410c]">Only in the Original</Key>
                <Key color="bg-[#1d4ed8]">Only in the Revised</Key>
                <Key color="bg-[#999]">The same</Key>
              </p>
              {scroller(
                2,
                `Differences on page ${page + 1}`,
                true,
                <>
                  <Picture canvas={pair.diff.canvas} label={`${status}, highlighted`} style={{ width: '100%' }} />
                  {marks}
                </>,
              )}
            </div>
          ) : (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Only the {pair.original ? 'Original' : 'Revised'} has this page, so there is nothing to compare it with.</p>
          )}
          <p className="text-sm text-slate-600">Outlined areas look different. Tiny shifts and shades are ignored. Two separate scans of the same paper rarely line up, so expect many outlines there.</p>
        </>
      )}
    </section>
  )
}

const Key = ({ color, children }: { color: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden="true" className={`size-3 rounded-xs ${color}`} />
    {children}
  </span>
)

function Picture({ canvas, label, style }: { canvas: HTMLCanvasElement; label: string; style: { width: string } }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => host.current?.replaceChildren(canvas), [canvas])
  return <div ref={host} role="img" aria-label={label} style={style} className="[&>canvas]:block [&>canvas]:h-auto [&>canvas]:w-full" />
}

function SizeNote({ pair: { original: a, revised: b } }: { pair: Pair }) {
  if (!a || !b) return null
  const inches = ({ size }: PageView) => `${(size.width / 72).toFixed(1)} × ${(size.height / 72).toFixed(1)} in`
  const resized = Math.abs(a.size.width - b.size.width) > 1 || Math.abs(a.size.height - b.size.height) > 1
  const turned = a.rotation !== b.rotation
  if (!resized && !turned) return null
  return (
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      {resized && `The pages have different sizes: Original ${inches(a)}, Revised ${inches(b)}. They are lined up at the top-left corner, not stretched. `}
      {turned && `The page rotation differs: Original ${a.rotation}°, Revised ${b.rotation}°. `}
      Unchanged content may show as different.
    </p>
  )
}
