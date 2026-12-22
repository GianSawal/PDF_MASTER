import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { clampRect, fromView, geometryOf, rectFromView, rectToView, viewSize, type MarkRect, type PageGeometry, type Placement } from '../lib/geometry'
import type { PdfSource } from '../lib/loadPdf'
import { MIN_MARK, moveInView, resizeBy, resizeFromCorner, type PlacementsApi } from '../lib/placements'
import { renderPage } from '../lib/render'
import { markNotes } from '../lib/marks'
import { PageThumb } from './PageThumb'

/** What a click on the page places: size in PDF units (upright as viewed) plus the tool's data. */
export type MarkTemplate<T> = { w: number; h: number; data: T }

type Props<T extends object> = {
  source: PdfSource
  api: PlacementsApi<T>
  template: MarkTemplate<T> | null
  /** Draws a mark's content; it fills the mark box. */
  renderMark: (mark: Placement<T>) => ReactNode
  /** Short name for lists and screen readers, e.g. "Signature" or "RECEIVED stamp". */
  describeMark: (mark: Placement<T>) => string
  /** Tool settings, shown at the top of the options panel. */
  options: ReactNode
  /** Export controls, shown at the bottom of the options panel. */
  footer: ReactNode
  /** "Choose a different file" control. */
  change: ReactNode
  /**
   * Optional: handles a click that places the template (e.g. on several pages) instead of adding one
   * mark. Returns the message to announce. The mark on the shown page, if any, should be selected.
   */
  onPlace?: (page: number, rect: MarkRect, data: T, g: PageGeometry) => string
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]
const CORNERS = [
  { x: -1, y: -1, cls: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize' },
  { x: 1, y: -1, cls: 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize' },
  { x: -1, y: 1, cls: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize' },
  { x: 1, y: 1, cls: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize' },
] as const

const WIDE = '(min-width: 64rem)' // Tailwind lg
const useWide = () =>
  useSyncExternalStore(
    (cb) => {
      const mq = matchMedia(WIDE)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => matchMedia(WIDE).matches,
  )

type Drag = {
  id: string
  pointerId: number
  kind: 'move' | { x: -1 | 1; y: -1 | 1 }
  start: { x: number; y: number }
  startView: { left: number; top: number; width: number; height: number }
  /** Latest rect; read on pointerup, which can arrive before React re-renders with the draft. */
  rect?: MarkRect
}

/**
 * Shared editor for placing marks (signatures, stamps) on pages.
 * Desktop: page rail | page with overlay | options panel. Mobile: page tray, page, settings drawer.
 */
export function PlacementEditor<T extends object>({ source, api, template, renderMark, describeMark, options, footer, change, onPlace }: Props<T>) {
  const notes = markNotes(source.features)
  const [pageIndex, setPageIndex] = useState(0)
  const [geometry, setGeometry] = useState<{ index: number; g: PageGeometry } | null>(null)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [stage, setStage] = useState({ width: 0, height: 0 })
  const [draft, setDraft] = useState<{ id: string; rect: MarkRect } | null>(null)
  const [trayOpen, setTrayOpen] = useState(true)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [renderError, setRenderError] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  // The latest rendered page. Kept in state, not written into the DOM, because the page box remounts
  // while a new page's size loads: a render that finishes in between must still reach the new box.
  const [drawn, setDrawn] = useState<{ index: number; scale: number; canvas: HTMLCanvasElement } | null>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const wide = useWide()

  // On a phone the settings drawer covers the page: close it when placing starts, so the next tap lands on the page.
  const armed = !!template
  const [wasArmed, setWasArmed] = useState(armed)
  if (armed !== wasArmed) {
    setWasArmed(armed)
    if (armed && !wide) setDrawerOpen(false)
  }

  const g = geometry?.index === pageIndex ? geometry.g : null
  const base = g ? viewSize(g, 1) : null
  const fitScale = base && stage.width ? Math.max(0.1, Math.min((stage.width - 32) / base.width, (stage.height - 32) / base.height)) : 0
  const scale = zoom === 'fit' ? fitScale : zoom
  const size = g && scale ? viewSize(g, scale) : null
  const pageMarks = api.marks.filter((m) => m.page === pageIndex)

  // Page geometry (crop box + rotation) from pdf.js.
  useEffect(() => {
    let live = true
    source.pdf.getPage(pageIndex + 1).then((p) => live && setGeometry({ index: pageIndex, g: geometryOf(p.view, p.rotate) }))
    return () => {
      live = false
    }
  }, [source.pdf, pageIndex])

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStage({ width: e.contentRect.width, height: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!scale) return
    const ac = new AbortController()
    renderPage(source.pdf, pageIndex, 0, { scale }, ac.signal)
      .then((canvas) => {
        if (!canvas) return
        setDrawn({ index: pageIndex, scale, canvas })
        setRenderError(false)
      })
      .catch(() => setRenderError(true))
    return () => ac.abort()
  }, [source.pdf, pageIndex, scale])

  // Only this page's canvas is shown (never the previous page's, stretched to the new size).
  const shown = drawn?.index === pageIndex ? drawn : null
  const canvasHost = useCallback((el: HTMLDivElement | null) => el?.replaceChildren(...(shown ? [shown.canvas] : [])), [shown])

  // Undo/redo shortcuts anywhere in the tool (not while typing).
  const onWindowKey = useEffectEvent((e: globalThis.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) api.redo()
      else api.undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      api.redo()
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onWindowKey)
    return () => window.removeEventListener('keydown', onWindowKey)
  }, [])

  function goTo(index: number) {
    if (index < 0 || index >= source.pageCount) return
    setPageIndex(index)
    api.select(null)
  }

  function where(m: Placement<T>) {
    if (!g) return ''
    const v = rectToView(g, 1, m.rect)
    const page = viewSize(g, 1)
    return `${Math.round((v.left / page.width) * 100)}% from left, ${Math.round((v.top / page.height) * 100)}% from top`
  }

  function pointerInView(e: { clientX: number; clientY: number }) {
    const box = overlay.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  function place(at: { x: number; y: number } | null) {
    if (!template || !g || !scale) return
    const center = at ? fromView(g, scale, at) : { x: (g.box.x0 + g.box.x1) / 2, y: (g.box.y0 + g.box.y1) / 2 }
    const rect = clampRect(g, { cx: center.x, cy: center.y, w: template.w, h: template.h })
    if (onPlace) setAnnouncement(onPlace(pageIndex, rect, template.data, g))
    else {
      api.add(pageIndex, rect, template.data)
      setAnnouncement(`Placed on page ${pageIndex + 1}.`)
    }
    // Focus the new mark so keyboard users can adjust it right away.
    requestAnimationFrame(() => overlay.current?.querySelector<HTMLElement>('[data-mark][data-selected="true"]')?.focus())
  }

  function onOverlayPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.target !== overlay.current) return
    if (template) place(pointerInView(e))
    else api.select(null)
  }

  function startDrag(e: PointerEvent<HTMLElement>, m: Placement<T>, kind: Drag['kind']) {
    if (!g || !scale || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    api.select(m.id)
    ;(e.currentTarget.closest('[data-mark]') as HTMLElement | null)?.focus({ preventScroll: true })
    drag.current = { id: m.id, pointerId: e.pointerId, kind, start: pointerInView(e), startView: rectToView(g, scale, m.rect) }
  }

  function onDragMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId || !g || !scale) return
    const p = pointerInView(e)
    const view =
      d.kind === 'move'
        ? { ...d.startView, left: d.startView.left + p.x - d.start.x, top: d.startView.top + p.y - d.start.y }
        : resizeFromCorner(d.startView, d.kind, p, MIN_MARK * scale)
    d.rect = clampRect(g, rectFromView(g, scale, view))
    setDraft({ id: d.id, rect: d.rect })
  }

  function endDrag(e: PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    if (d.rect) {
      api.update(d.id, { rect: d.rect } as Partial<Placement<T>>)
      setAnnouncement(d.kind === 'move' ? 'Moved.' : 'Resized.')
    }
    setDraft(null)
  }

  function onMarkKey(e: KeyboardEvent<HTMLElement>, m: Placement<T>) {
    if (!g) return
    const step = e.shiftKey ? 10 : 1 // points
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    let rect = null
    if (moves[e.key]) rect = moveInView(g, m.rect, ...moves[e.key])
    else if (e.key === '+' || e.key === '=') rect = resizeBy(g, m.rect, 1.1)
    else if (e.key === '-' || e.key === '_') rect = resizeBy(g, m.rect, 1 / 1.1)
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      api.remove(m.id)
      setAnnouncement(`${describeMark(m)} removed.`)
      overlay.current?.focus()
      return
    } else if (e.key === 'Escape') {
      api.select(null)
      ;(e.currentTarget as HTMLElement).blur()
      return
    }
    if (!rect) return
    e.preventDefault()
    api.update(m.id, { rect } as Partial<Placement<T>>)
  }

  const btn = 'rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent'
  const stepZoom = (dir: 1 | -1) => {
    const cur = zoom === 'fit' ? fitScale : zoom
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01)
    if (next) setZoom(next)
  }

  return (
    <div className="grid grid-cols-1 gap-4 pb-16 [grid-template-areas:'rail'_'stage'] lg:h-[max(36rem,calc(100dvh-13rem))] lg:grid-cols-[10rem_minmax(0,1fr)_21rem] lg:pb-0 lg:[grid-template-areas:'rail_stage_panel']">
      {/* Page rail / tray */}
      <section aria-labelledby="pe-rail" className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white [grid-area:rail]">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
          <h2 id="pe-rail" className="text-sm font-semibold text-slate-900">
            {source.pageCount} {source.pageCount === 1 ? 'page' : 'pages'}
          </h2>
          <button type="button" onClick={() => setTrayOpen((o) => !o)} aria-expanded={trayOpen} aria-controls="pe-pages" className="text-sm font-medium text-accent lg:hidden">
            {trayOpen ? 'Hide' : 'Show'}
          </button>
        </div>
        <ol id="pe-pages" className={`${trayOpen ? 'flex' : 'hidden'} min-h-0 flex-1 gap-2 overflow-x-auto p-2 lg:flex lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto`}>
          {Array.from({ length: source.pageCount }, (_, i) => {
            const count = api.marks.filter((m) => m.page === i).length
            return (
              <li key={i} className="shrink-0">
                <button
                  type="button"
                  onClick={() => goTo(i)}
                  aria-current={i === pageIndex ? 'page' : undefined}
                  // relative: contains the sr-only text, which is absolutely positioned and would otherwise widen the page
                  className={`relative flex w-full flex-col items-center gap-1 rounded-lg border-2 p-1.5 ${i === pageIndex ? 'border-accent' : 'border-transparent hover:border-slate-200'}`}
                >
                  <PageThumb pdf={source.pdf} index={i} size={96} label="" />
                  {/* Accessible name is the visible text plus hidden words: "Page 3, 2 marks". */}
                  <span className="flex items-center gap-1 text-xs text-slate-700">
                    <span className="sr-only">Page </span>
                    {i + 1}
                    {count > 0 && <span className="sr-only">,</span>}
                    {count > 0 && (
                      <span className="rounded-full bg-accent px-1.5 text-[0.65rem] font-semibold text-white">
                        {count}
                        <span className="sr-only"> {count === 1 ? 'mark' : 'marks'}</span>
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </section>

      {/* Page with overlay */}
      <section aria-label="Page" className="flex min-h-[60vh] flex-col rounded-xl border border-slate-200 bg-white [grid-area:stage] lg:min-h-0">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 px-2 py-1.5">
          <button type="button" className={btn} onClick={() => goTo(pageIndex - 1)} disabled={pageIndex === 0} aria-label="Previous page">
            ‹
          </button>
          <span className="text-sm text-slate-700">
            Page {pageIndex + 1} of {source.pageCount}
          </span>
          <button type="button" className={btn} onClick={() => goTo(pageIndex + 1)} disabled={pageIndex >= source.pageCount - 1} aria-label="Next page">
            ›
          </button>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <button type="button" className={btn} onClick={() => stepZoom(-1)} aria-label="Zoom out">
            −
          </button>
          <span className="w-12 text-center text-sm text-slate-700">{zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`}</span>
          <button type="button" className={btn} onClick={() => stepZoom(1)} aria-label="Zoom in">
            +
          </button>
          {zoom !== 'fit' && (
            <button type="button" className={btn} onClick={() => setZoom('fit')} aria-label="Fit to page">
              Fit page
            </button>
          )}
        </div>
        {/* Always shown, so starting to place doesn't resize the page under the pointer. */}
        <p className={`min-h-[2.25rem] border-b border-slate-200 px-3 py-1.5 text-sm text-slate-800 ${template ? 'bg-accent-soft/40' : 'bg-white'}`}>
          {template ? (
            <>
              Click or tap the page to place it, or{' '}
              <button type="button" onClick={() => place(null)} className="font-medium text-accent underline">
                place it in the centre
              </button>
              .
            </>
          ) : (
            'Drag a mark to move it, or drag a corner to resize it.'
          )}
        </p>
        <div ref={stageRef} className="relative min-h-0 flex-1 overflow-auto bg-slate-100">
          <div className="flex min-h-full min-w-fit items-center justify-center p-4">
            {size && (
              <div className="relative shrink-0 bg-white shadow" style={{ width: size.width, height: size.height }}>
                <div
                  ref={canvasHost}
                  data-page-canvas
                  data-rendered={shown ? `${shown.index}@${shown.scale}` : undefined} // which page is drawn; tests wait on it
                  className="absolute inset-0"
                  aria-hidden="true"
                />
                <div
                  ref={overlay}
                  tabIndex={-1}
                  onPointerDown={onOverlayPointerDown}
                  aria-label={`Page ${pageIndex + 1}`}
                  role="group"
                  className={`absolute inset-0 outline-none ${template ? 'cursor-crosshair' : ''}`}
                >
                  {pageMarks.map((m) => {
                    const rect = draft?.id === m.id ? draft.rect : m.rect
                    const v = rectToView(g!, scale, rect)
                    const selected = api.selected?.id === m.id
                    return (
                      <div
                        key={m.id}
                        data-mark
                        data-selected={selected}
                        role="button"
                        tabIndex={0}
                        aria-label={`${describeMark(m)}, page ${m.page + 1}, ${where({ ...m, rect })}`}
                        aria-describedby="pe-mark-help"
                        aria-pressed={selected}
                        onPointerDown={(e) => startDrag(e, m, 'move')}
                        onPointerMove={onDragMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onFocus={() => api.select(m.id)}
                        onKeyDown={(e) => onMarkKey(e, m)}
                        style={{ left: v.left, top: v.top, width: v.width, height: v.height }}
                        className={`absolute cursor-move touch-none select-none outline-offset-2 ${selected ? 'outline-2 outline-dashed outline-accent' : 'hover:outline-1 hover:outline-dashed hover:outline-slate-400'}`}
                      >
                        <div className="pointer-events-none h-full w-full">{renderMark({ ...m, rect })}</div>
                        {selected &&
                          CORNERS.map((c) => (
                            <div
                              key={`${c.x}${c.y}`}
                              aria-hidden="true"
                              data-handle={`${c.x},${c.y}`}
                              onPointerDown={(e) => startDrag(e, m, { x: c.x, y: c.y })}
                              onPointerMove={onDragMove}
                              onPointerUp={endDrag}
                              onPointerCancel={endDrag}
                              className={`absolute size-4 touch-none rounded-sm border-2 border-accent bg-white ${c.cls} pointer-coarse:size-6`}
                            />
                          ))}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
          {renderError && <p className="absolute inset-x-0 top-4 text-center text-sm text-red-700">This page couldn't be previewed.</p>}
        </div>
      </section>

      {/* Options panel (desktop) / settings drawer (mobile) */}
      <aside
        aria-label="Settings"
        className={`fixed inset-x-0 bottom-0 z-20 flex max-h-[80dvh] flex-col rounded-t-2xl border border-slate-200 bg-white shadow-[0_-8px_24px_rgba(15,23,42,0.12)] transition-transform duration-200 lg:static lg:z-auto lg:max-h-none lg:min-h-0 lg:translate-y-0 lg:rounded-xl lg:shadow-none lg:[grid-area:panel] ${
          drawerOpen ? 'translate-y-0' : 'translate-y-[calc(100%-3.5rem)]'
        }`}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen((o) => !o)}
          aria-expanded={drawerOpen}
          aria-controls="pe-panel"
          className="flex h-14 shrink-0 items-center justify-between px-4 font-medium text-slate-900 lg:hidden"
        >
          <span>
            Settings · {api.marks.length} {api.marks.length === 1 ? 'mark' : 'marks'}
          </span>
          <span aria-hidden="true">{drawerOpen ? '▾' : '▴'}</span>
        </button>
        <div id="pe-panel" inert={!wide && !drawerOpen} className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 pt-0 lg:pt-4">
          <div>
            <p className="truncate text-sm font-medium text-slate-900">{source.name}</p>
            <p className="text-xs text-slate-600">{change}</p>
            {notes.length > 0 && (
              <ul className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </div>
          {options}

          <section aria-labelledby="pe-marks">
            <div className="flex items-center justify-between">
              <h2 id="pe-marks" className="text-sm font-semibold text-slate-900">
                Placed ({api.marks.length})
              </h2>
              <div className="flex gap-1">
                <button type="button" className={`${btn} border border-slate-300`} onClick={api.undo} disabled={!api.canUndo} aria-keyshortcuts="Control+Z">
                  Undo
                </button>
                <button type="button" className={`${btn} border border-slate-300`} onClick={api.redo} disabled={!api.canRedo} aria-keyshortcuts="Control+Y">
                  Redo
                </button>
              </div>
            </div>
            {api.marks.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">Nothing placed yet.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1">
                {api.marks.map((m) => (
                  <li key={m.id} className={`flex items-center gap-2 rounded-lg px-2 py-1 text-sm ${api.selected?.id === m.id ? 'bg-accent-soft/50' : ''}`}>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-slate-800 hover:text-accent"
                      onClick={() => {
                        setPageIndex(m.page)
                        api.select(m.id)
                      }}
                    >
                      {describeMark(m)} · page {m.page + 1}
                    </button>
                    <button type="button" onClick={() => api.remove(m.id)} aria-label={`Remove ${describeMark(m)} on page ${m.page + 1}`} className="rounded px-2 py-1 text-slate-600 hover:bg-red-50 hover:text-red-700">
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p id="pe-mark-help" className="mt-2 text-xs text-slate-600">
              Drag to move, drag a corner to resize. With the keyboard: arrow keys move (Shift for bigger steps), + and − resize, Delete removes.
            </p>
          </section>
          {footer}
        </div>
      </aside>

      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  )
}
