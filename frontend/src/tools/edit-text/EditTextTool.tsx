import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ExportPanel } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { PdfViewer } from '../../components/PdfViewer'
import { ServiceGate } from '../../components/ServiceGate'
import { SingleFileGate } from '../../components/SingleFileGate'
import { fromView, rectToView, toView, viewSize, type PageGeometry, type Point, type ViewRect } from '../../lib/geometry'
import { useHistory } from '../../lib/history'
import { changeText, readText, type Align, type NewText, type TextChange, type TextLine, type TextNote, type TextPage, type TextStyle, type TextWork } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { openPdf } from '../../lib/pdfjs'
import { useGeometries } from '../../lib/useGeometries'

export default function EditTextTool() {
  return (
    <ServiceGate kind="edit-text" task="Editing text" queued={false}>
      {() => <SingleFileGate>{(source, change) => <TextGate source={source} change={change} />}</SingleFileGate>}
    </ServiceGate>
  )
}

const SIMILAR = 'A similar font is used, because the original isn’t on this computer or lacks a letter you typed.'
const SCAN = 'If it’s a scan, its pages are pictures, so their words can’t be edited here.'

function TextGate({ source, change }: { source: PdfSource; change: ReactNode }) {
  const file = useMemo(() => new File([source.bytes as BlobPart], source.name, { type: 'application/pdf' }), [source])
  const [pages, setPages] = useState<TextPage[] | string | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    const ac = new AbortController()
    readText(file, ac.signal).then(setPages, (e: Error) => ac.signal.aborted || setPages(e.message))
    return () => ac.abort()
  }, [file, tries])

  if (!pages) return <p role="status" className="text-slate-600">Looking for text…</p>
  const card = <FileCard source={source} change={change} notes={source.features.signed ? ['Digitally signed. Editing changes the file, so that digital signature will no longer verify.'] : []} />
  if (typeof pages === 'string') {
    return (
      <div className="flex max-w-xl flex-col gap-4">
        {card}
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
          {pages}
          <button type="button" onClick={() => (setPages(null), setTries(tries + 1))} className="mt-2 block font-medium underline">
            Try again
          </button>
        </div>
      </div>
    )
  }
  return <Workspace source={source} file={file} pages={pages} card={card} />
}

type Shown = { work: TextWork; pdf?: PDFDocumentProxy; data?: Blob; notes: TextNote[]; error?: string }

/** The PDF with the changes made, exactly as it will be downloaded. */
function useChanged(file: File, work: TextWork) {
  const [shown, setShown] = useState<Shown>({ work, notes: [] })
  const any = work.changes.length + work.added.length > 0
  useEffect(() => {
    if (!any) return
    const ac = new AbortController()
    // A short wait, so that moving something with the arrow keys asks once
    new Promise((r) => setTimeout(r, 200))
      .then(() => changeText(file, work, ac.signal))
      .then(async ({ data, notes }) => {
        const pdf = await openPdf(new Uint8Array(await data.arrayBuffer())).promise
        if (ac.signal.aborted) void pdf.loadingTask.destroy()
        else setShown({ work, pdf, data, notes })
      })
      .catch((e: Error) => ac.signal.aborted || setShown((old) => ({ ...old, work, data: undefined, error: e.message })))
    return () => ac.abort()
  }, [file, work, any])
  const { pdf } = shown
  useEffect(() => () => void pdf?.loadingTask.destroy(), [pdf])
  return { ...(any ? shown : { work, notes: [] as TextNote[] }), waiting: any && shown.work !== work } as Shown & { waiting: boolean }
}

const btn = 'rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-40'
const NONE: TextWork = { changes: [], added: [] }
const PLAIN: TextStyle = { size: 11, family: 'arial', bold: false, color: '#000000' }
const without = (work: TextWork, x: TextChange | NewText): TextWork => ({ changes: work.changes.filter((c) => c !== x), added: work.added.filter((a) => a !== x) })

/** Where new text sits on the displayed page. Its width is a guess until the service has measured it. */
function newTextView(g: PageGeometry, t: NewText, width = t.text.length * t.size * 0.5): ViewRect {
  const p = toView(g, 1, t)
  return { left: p.x, top: p.y - t.size * 0.85, width: Math.max(width, t.size), height: t.size * 1.15 }
}

/** The style of the line closest to a spot. */
function styleNear(lines: TextLine[], p: Point): TextStyle {
  const far = ({ box: [x0, y0, x1, y1] }: TextLine) => Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(y0 - p.y, 0, p.y - y1))
  const line = lines.reduce<TextLine | null>((a, b) => (a && far(a) <= far(b) ? a : b), null)
  return line ? { ...line.style, size: Math.min(200, Math.max(4, line.style.size)) } : PLAIN
}

function Workspace({ source, file, pages, card }: { source: PdfSource; file: File; pages: TextPage[]; card: ReactNode }) {
  const [current, setCurrent] = useState(Math.max(0, pages.findIndex((p) => p.lines.length)))
  const [chosen, setChosen] = useState<{ page: number; line: TextLine } | null>(null)
  const [stem, setStem] = useState(baseName(outputName(source.name, 'edited')))
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<NewText | null>(null)
  const { state: work, set, undo, redo, canUndo, canRedo, rev } = useHistory(NONE)
  const { changes, added } = work
  const total = changes.length + added.length
  const now = useChanged(file, work)
  const geoms = useGeometries(source)
  const pdf = now.pdf ?? source.pdf
  const views = useMemo(() => pages.map((_, index) => ({ pdf, index, rotation: 0 })), [pages, pdf])

  const find = (page: number, id: number) => changes.find((c) => c.page === page && c.line === id)
  const put = (page: number, line: TextLine, next: Pick<TextChange, 'text' | 'align' | 'fit'> | null) =>
    set((old) => {
      const rest = old.changes.filter((c) => c.page !== page || c.line !== line.id)
      if (next && next.text !== line.text) return { ...old, changes: [...rest, { page, line: line.id, was: line.text, ...next }] }
      return rest.length === old.changes.length ? old : { ...old, changes: rest }
    })
  const putNew = (t: NewText) => set((old) => ({ ...old, added: old.added.some((a) => a.id === t.id) ? old.added.map((a) => (a.id === t.id ? t : a)) : [...old.added, t] }))
  const clear = () => {
    setChosen(null)
    setDraft(null)
    setAdding(false)
  }
  const show = (i: number) => {
    clear()
    setCurrent(i)
  }
  const openNew = (t: NewText) => {
    show(t.page)
    setDraft(t)
  }
  /** `v`: the spot on the displayed page, halfway up the new text. */
  const startAt = (g: PageGeometry, v: Point) => {
    const style = styleNear(pages[current].lines, fromView(g, 1, v))
    openNew({ id: crypto.randomUUID(), page: current, text: '', ...style, ...fromView(g, 1, { x: v.x, y: v.y + style.size * 0.35 }) })
  }
  const choose = (page: number, id: number) => {
    show(page)
    setChosen({ page, line: pages[page].lines.find((l) => l.id === id)! })
  }
  const close = () => {
    if (chosen) document.getElementById(`line-${chosen.line.id}`)?.focus()
    setChosen(null)
  }

  const page = pages[current]
  const draftIsNew = draft && !added.some((a) => a.id === draft.id)
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Pages" className="flex flex-col gap-2 lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        <a href="#edit-panel" className="sr-only focus:not-sr-only focus:rounded focus:bg-white focus:px-3 focus:py-2">
          Skip the lines on this page
        </a>
        <div className="min-h-0 flex-1">
          <PdfViewer
            pages={views}
            current={current}
            onCurrentChange={show}
            overlay={
              geoms && (
                <>
                  {page.lines.map((line) => (
                    <LineButton
                      key={line.id}
                      line={line}
                      g={geoms[current]}
                      text={find(current, line.id)?.text ?? line.text}
                      changed={!!find(current, line.id)}
                      active={chosen?.page === current && chosen.line.id === line.id}
                      onClick={() => choose(current, line.id)}
                    />
                  ))}
                  {added.map((t) =>
                    t.page !== current ? null : (
                      <NewTextBox key={t.id} t={t} g={geoms[current]} width={now.notes.find((n) => n.id === t.id)?.width} active={draft?.id === t.id} onOpen={() => openNew(t)} onMove={(to) => (putNew({ ...t, ...to }), setDraft(null))} />
                    ),
                  )}
                  {draftIsNew && draft.page === current && <Spot g={geoms[current]} t={draft} />}
                  {adding && <PickSpot g={geoms[current]} onPick={(v) => startAt(geoms[current], v)} onCancel={() => setAdding(false)} />}
                </>
              )
            }
          />
        </div>
        <p className="min-h-10 text-sm text-slate-600" role="status">{/* Two lines, so the page doesn't change size when the message does */}
          {adding ? 'Click where the new text should start.'
          : now.waiting ? 'Updating the page…'
          : !page.lines.length ? `No text on this page can be edited, but you can add new text. ${SCAN}`
          : `Click a line of text to edit it.${page.left_out ? ' Some text on this page can’t be edited, because of how this PDF was made.' : ''}`}
        </p>
      </section>

      <section id="edit-panel" tabIndex={-1} aria-label="Editing" className="flex min-w-0 flex-col gap-5">
        {card}
        <button type="button" aria-pressed={adding} onClick={() => (clear(), setAdding(!adding))} className="rounded-lg border border-accent bg-white px-4 py-2.5 font-medium text-accent hover:bg-accent-soft/50 aria-pressed:bg-accent aria-pressed:text-white">
          {adding ? 'Cancel adding text' : 'Add new text'}
        </button>
        {draft && (
          <NewTextForm
            key={draft.id}
            draft={draft}
            isNew={!!draftIsNew}
            onApply={(t) => (putNew(t), setDraft(null), setTimeout(() => document.getElementById(`new-${t.id}`)?.focus()))}
            onCancel={() => setDraft(null)}
          />
        )}
        {chosen && (
          <LineForm
            key={`${chosen.page}-${chosen.line.id}`}
            line={chosen.line}
            change={find(chosen.page, chosen.line.id)}
            onApply={(next) => (put(chosen.page, chosen.line, next), close())}
            onCancel={close}
          />
        )}
        <section aria-label="Changes" className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Changes ({total})</h2>
            <div className="flex gap-1">
              <button type="button" className={btn} onClick={() => (clear(), undo())} disabled={!canUndo}>Undo</button>
              <button type="button" className={btn} onClick={() => (clear(), redo())} disabled={!canRedo}>Redo</button>
            </div>
          </div>
          {now.error && !now.waiting && (
            <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {now.error} The last change isn’t shown on the page.
            </p>
          )}
          {!total && <p className="mt-2 text-sm text-slate-600">Nothing changed yet.</p>}
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {changes.map((c) => (
              <ChangeItem
                key={`${c.page}-${c.line}`}
                change={c}
                note={now.waiting ? undefined : now.notes.find((n) => n.page === c.page && n.line === c.line)}
                onEdit={() => choose(c.page, c.line)}
                onFit={() => set((old) => ({ ...old, changes: old.changes.map((x) => (x === c ? { ...c, fit: true } : x)) }))}
                onBack={() => (clear(), set((old) => without(old, c)))}
              />
            ))}
            {added.map((t) => {
              const note = now.waiting ? undefined : now.notes.find((n) => n.id === t.id)
              const v = geoms && note && newTextView(geoms[t.page], t, note.width)
              return (
                <li key={t.id} className="py-3 text-sm">
                  <p className="text-slate-500">Page {t.page + 1}: new text</p>
                  <p className="break-words text-slate-900">{t.text}</p>
                  {v && v.left + v.width > viewSize(geoms[t.page], 1).width && <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-amber-900">Runs off the page. Shorten it, move it, or use smaller letters.</p>}
                  {note?.font && <p className="mt-1 text-slate-600">{SIMILAR}</p>}
                  <div className="mt-1 flex gap-4">
                    <button type="button" onClick={() => openNew(t)} className="font-medium text-accent underline">Edit again</button>
                    <button type="button" onClick={() => (clear(), set((old) => without(old, t)))} className="font-medium text-accent underline">Remove</button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
        <ExportPanel
          key={rev}
          summary="Saves a new copy. Your original file stays as it is. The service on this computer makes the changes and keeps no copy. To hide confidential information, don’t rely on this tool alone: bookmarks, comments or attachments can still contain the words."
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setStem}
          suffix=".pdf"
          action="Download edited PDF"
          blocker={!total ? 'Change or add some text first.' : now.waiting ? 'Updating the page…' : now.data ? null : 'Undo or correct the last change first.'}
          run={async () => ({ name: `${baseName(stem)}.pdf`, data: now.data!, type: 'application/pdf', message: `Saved with ${total} ${total === 1 ? 'change' : 'changes'}.` })}
        />
      </section>
    </div>
  )
}

const pct = (a: number, of: number) => `${(a / of) * 100}%`
const place = (g: PageGeometry, v: ViewRect) => {
  const page = viewSize(g, 1)
  return { left: pct(v.left, page.width), top: pct(v.top, page.height), width: pct(v.width, page.width), height: pct(v.height, page.height) }
}

/** Covers the page while a spot is chosen. With the keyboard, Enter picks the middle; the arrow keys can move the text afterwards. */
function PickSpot({ g, onPick, onCancel }: { g: PageGeometry; onPick: (v: Point) => void; onCancel: () => void }) {
  const el = useRef<HTMLButtonElement>(null)
  useEffect(() => el.current?.focus({ preventScroll: true }), [])
  return (
    <button
      ref={el}
      type="button"
      aria-label="Choose where the new text starts. Enter puts it in the middle of the page."
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      onClick={(e) => {
        const b = e.currentTarget.getBoundingClientRect()
        const page = viewSize(g, 1)
        onPick(e.detail ? { x: ((e.clientX - b.left) / b.width) * page.width, y: ((e.clientY - b.top) / b.height) * page.height } : { x: page.width / 2, y: page.height / 2 })
      }}
      className="pointer-events-auto absolute inset-0 cursor-crosshair bg-accent/5 outline-2 -outline-offset-2 outline-accent"
    />
  )
}

const Spot = ({ g, t }: { g: PageGeometry; t: NewText }) => <div aria-hidden="true" className="absolute animate-pulse border-l-2 border-accent motion-reduce:animate-none" style={{ ...place(g, newTextView(g, t)), width: 0 }} />

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** New text on the page: click to edit, drag or use the arrow keys to move. */
function NewTextBox({ t, g, width, active, onOpen, onMove }: { t: NewText; g: PageGeometry; width?: number; active: boolean; onOpen: () => void; onMove: (to: Point) => void }) {
  const [by, setShown] = useState<Point>({ x: 0, y: 0 }) // moved so far, in PDF units as seen on screen
  const latest = useRef(by) // a fast release can come before the last move is drawn
  const setBy = (p: Point) => {
    latest.current = p
    setShown(p)
  }
  const from = useRef<{ x: number; y: number; scale: number } | null>(null)
  const dragged = useRef(false)
  const page = viewSize(g, 1)
  const start = toView(g, 1, t)
  // Its start stays on the page, so it can always be reached.
  const held = (x: number, y: number) => ({ x: Math.min(Math.max(x, -start.x), page.width - t.size - start.x), y: Math.min(Math.max(y, t.size * 0.85 - start.y), page.height - start.y) })
  const drop = () => {
    from.current = null
    const { x, y } = latest.current
    if (x || y) onMove(fromView(g, 1, { x: start.x + x, y: start.y + y }))
    setBy({ x: 0, y: 0 })
  }
  const drag = (e: PointerEvent) => {
    const f = from.current
    if (!f || (!dragged.current && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 4)) return
    dragged.current = true
    setBy(held((e.clientX - f.x) * f.scale, (e.clientY - f.y) * f.scale))
  }
  const v = newTextView(g, t, width)
  return (
    <button
      type="button"
      id={`new-${t.id}`}
      aria-label={`New text: ${t.text}. Enter edits it, arrow keys move it.`}
      onClick={() => (dragged.current ? (dragged.current = false) : onOpen())}
      onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        dragged.current = false
        from.current = { x: e.clientX, y: e.clientY, scale: page.width / e.currentTarget.parentElement!.getBoundingClientRect().width }
      }}
      onPointerMove={drag}
      onPointerUp={(e) => (drag(e), drop())} // the last move may not have been reported
      onPointerCancel={() => ((from.current = null), setBy({ x: 0, y: 0 }))}
      onKeyDown={(e: KeyboardEvent) => {
        const dir = ARROWS[e.key]
        if (!dir) return
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        setBy(held(latest.current.x + dir[0] * step, latest.current.y + dir[1] * step))
      }}
      onKeyUp={(e) => ARROWS[e.key] && drop()}
      onBlur={() => from.current || drop()} // Safari takes the focus away when a drag starts
      className={`pointer-events-auto absolute cursor-move touch-none rounded-sm hover:bg-accent/15 focus-visible:bg-accent/15 ${by.x || by.y ? 'bg-accent/30' : ''} ${active ? 'ring-2 ring-accent' : 'ring-1 ring-amber-600'}`}
      style={place(g, { ...v, left: v.left + by.x, top: v.top + by.y })}
    />
  )
}

const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-accent'

function NewTextForm({ draft, isNew, onApply, onCancel }: { draft: NewText; isNew: boolean; onApply: (t: NewText) => void; onCancel: () => void }) {
  const [t, setT] = useState(draft)
  const [size, setSize] = useState(String(draft.size))
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const ok = Number(size) >= 4 && Number(size) <= 200
  return (
    <form
      aria-label="Text to add"
      onSubmit={(e) => (e.preventDefault(), t.text.trim() && ok && onApply({ ...t, text: t.text.trim(), size: Number(size) }))}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="rounded-xl border-2 border-accent bg-white p-4 text-sm font-medium text-slate-700"
    >
      <label htmlFor="new-text">New text</label>
      <input ref={input} id="new-text" value={t.text} maxLength={1000} autoComplete="off" onChange={(e) => setT({ ...t, text: e.target.value })} className={`${field} text-base font-normal`} />
      <div className="mt-3 grid grid-cols-[1fr_5.5rem_4rem] gap-3">
        <label>
          Font
          <select value={t.family} onChange={(e) => setT({ ...t, family: e.target.value as NewText['family'] })} className={`${field} font-normal`}>
            <option value="arial">Arial</option>
            <option value="times">Times New Roman</option>
            <option value="calibri">Calibri</option>
            <option value="courier">Courier New</option>
          </select>
        </label>
        <label>
          Size
          <input type="number" min={4} max={200} step={0.5} required value={size} onChange={(e) => setSize(e.target.value)} className={`${field} font-normal`} />
        </label>
        <label>
          Colour
          <input type="color" value={t.color} onChange={(e) => setT({ ...t, color: e.target.value })} className="mt-1 block h-10 w-full rounded-lg border border-slate-300 bg-white p-1" />
        </label>
      </div>
      <label className="mt-3 flex items-center gap-2">
        <input type="checkbox" checked={t.bold} onChange={(e) => setT({ ...t, bold: e.target.checked })} className="accent-accent" />
        Bold
      </label>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={!t.text.trim() || !ok} className="rounded-lg bg-accent px-4 py-2 text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-slate-300">{isNew ? 'Add' : 'Apply'}</button>
        <button type="button" className={btn} onClick={onCancel}>Cancel</button>
      </div>
      <p className="mt-3 font-normal text-slate-600">To move it afterwards, drag it on the page or use the arrow keys (Shift for bigger steps).</p>
    </form>
  )
}

function LineButton({ line, g, text, changed, active, onClick }: { line: TextLine; g: PageGeometry; text: string; changed: boolean; active: boolean; onClick: () => void }) {
  const [x0, y0, x1, y1] = line.box
  const [w, h] = [x1 - x0 + 3, y1 - y0 + 3]
  const v = rectToView(g, 1, { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ...(g.rotation % 180 ? { w: h, h: w } : { w, h }) })
  return (
    <button
      type="button"
      id={`line-${line.id}`}
      aria-label={text ? `Edit: ${text}` : `Edit deleted line: ${line.text}`}
      onClick={onClick}
      className={`pointer-events-auto absolute cursor-text rounded-sm hover:bg-accent/15 focus-visible:bg-accent/15 ${active ? 'bg-accent/15 ring-2 ring-accent' : changed ? 'ring-1 ring-amber-600' : 'ring-accent/40 hover:ring-1'}`}
      style={place(g, v)}
    />
  )
}

function LineForm({ line, change, onApply, onCancel }: { line: TextLine; change?: TextChange; onApply: (next: Pick<TextChange, 'text' | 'align' | 'fit'>) => void; onCancel: () => void }) {
  const [text, setText] = useState(change?.text ?? line.text)
  const [align, setAlign] = useState<Align>(change?.align ?? line.align)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const apply = (value: string) => onApply({ text: value.trim(), align, fit: change?.fit ?? false })
  return (
    <form
      aria-label="Edit line"
      onSubmit={(e) => (e.preventDefault(), apply(text))}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="rounded-xl border-2 border-accent bg-white p-4"
    >
      <label htmlFor="line-text" className="block text-sm font-medium text-slate-700">
        Line of text
      </label>
      <input ref={input} id="line-text" value={text} maxLength={1000} autoComplete="off" onChange={(e) => setText(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-accent" />
      <label htmlFor="line-align" className="mt-3 block text-sm font-medium text-slate-700">
        If the length changes
      </label>
      <select id="line-align" value={align} onChange={(e) => setAlign(e.target.value as Align)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
        <option value="left">Keep the left edge in place</option>
        <option value="centre">Keep it centred</option>
        <option value="right">Keep the right edge in place</option>
      </select>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">Apply</button>
        <button type="button" className={btn} onClick={() => apply('')}>Delete line</button>
        <button type="button" className={btn} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function ChangeItem({ change, note, onEdit, onFit, onBack }: { change: TextChange; note?: TextNote; onEdit: () => void; onFit: () => void; onBack: () => void }) {
  return (
    <li className="py-3 text-sm">
      <p className="break-words text-slate-500">
        Page {change.page + 1}: <del>{change.was}</del>
      </p>
      <p className="break-words text-slate-900">{change.text || <em>Deleted</em>}</p>
      {note?.over && (
        <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-amber-900">
          {change.fit ? 'Still too long at half size.' : `About ${Math.round((note.over - 1) * 100)}% too long for its space, so it may overlap what’s next to it.`} Shorten it
          {change.fit ? '.' : <>{' '}or <button type="button" onClick={onFit} className="font-medium underline">make the letters smaller</button>.</>}
        </p>
      )}
      {!!note?.size && <p className="mt-1 text-slate-600">Letters made smaller: {note.size}% of their size.</p>}
      {note?.font && <p className="mt-1 text-slate-600">{SIMILAR}</p>}
      <div className="mt-1 flex gap-4">
        <button type="button" onClick={onEdit} className="font-medium text-accent underline">Edit again</button>
        <button type="button" onClick={onBack} className="font-medium text-accent underline">Put back</button>
      </div>
    </li>
  )
}
