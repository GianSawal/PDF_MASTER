import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ExportPanel } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { PdfViewer } from '../../components/PdfViewer'
import { ServiceGate } from '../../components/ServiceGate'
import { SingleFileGate } from '../../components/SingleFileGate'
import { rectToView, viewSize, type PageGeometry } from '../../lib/geometry'
import { useHistory } from '../../lib/history'
import { changeText, readText, type Align, type TextChange, type TextLine, type TextNote, type TextPage } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { openPdf } from '../../lib/pdfjs'
import { useGeometries } from '../../lib/useGeometries'

export default function EditTextTool() {
  return (
    <ServiceGate kind="change-text" task="Editing text" queued={false}>
      {() => <SingleFileGate>{(source, change) => <TextGate source={source} change={change} />}</SingleFileGate>}
    </ServiceGate>
  )
}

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
  if (typeof pages === 'string' || !pages.some((p) => p.lines.length)) {
    return (
      <div className="flex max-w-xl flex-col gap-4">
        {card}
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
          {typeof pages === 'string' ? pages : `No text in this PDF can be edited. ${SCAN}`}
          {typeof pages === 'string' && (
            <button type="button" onClick={() => (setPages(null), setTries(tries + 1))} className="mt-2 block font-medium underline">
              Try again
            </button>
          )}
        </div>
      </div>
    )
  }
  return <Workspace source={source} file={file} pages={pages} card={card} />
}

type Shown = { changes: TextChange[]; pdf?: PDFDocumentProxy; data?: Blob; notes: TextNote[]; error?: string }

/** The PDF with the changes made, exactly as it will be downloaded. */
function useChanged(file: File, changes: TextChange[]) {
  const [shown, setShown] = useState<Shown>({ changes, notes: [] })
  useEffect(() => {
    if (!changes.length) return
    const ac = new AbortController()
    changeText(file, changes, ac.signal)
      .then(async ({ data, notes }) => {
        const pdf = await openPdf(new Uint8Array(await data.arrayBuffer())).promise
        if (ac.signal.aborted) void pdf.loadingTask.destroy()
        else setShown({ changes, pdf, data, notes })
      })
      .catch((e: Error) => ac.signal.aborted || setShown((old) => ({ ...old, changes, data: undefined, error: e.message })))
    return () => ac.abort()
  }, [file, changes])
  const { pdf } = shown
  useEffect(() => () => void pdf?.loadingTask.destroy(), [pdf])
  return { ...(changes.length ? shown : { changes, notes: [] as TextNote[] }), waiting: changes.length > 0 && shown.changes !== changes } as Shown & { waiting: boolean }
}

const btn = 'rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-40'
const NONE: TextChange[] = []

function Workspace({ source, file, pages, card }: { source: PdfSource; file: File; pages: TextPage[]; card: ReactNode }) {
  const [current, setCurrent] = useState(Math.max(0, pages.findIndex((p) => p.lines.length)))
  const [chosen, setChosen] = useState<{ page: number; line: TextLine } | null>(null)
  const [stem, setStem] = useState(baseName(outputName(source.name, 'edited')))
  const { state: changes, set, undo, redo, canUndo, canRedo, rev } = useHistory(NONE)
  const now = useChanged(file, changes)
  const geoms = useGeometries(source)
  const pdf = now.pdf ?? source.pdf
  const views = useMemo(() => pages.map((_, index) => ({ pdf, index, rotation: 0 })), [pages, pdf])

  const find = (page: number, id: number) => changes.find((c) => c.page === page && c.line === id)
  const put = (page: number, line: TextLine, next: Pick<TextChange, 'text' | 'align' | 'fit'> | null) =>
    set((old) => {
      const rest = old.filter((c) => c.page !== page || c.line !== line.id)
      return next && next.text !== line.text ? [...rest, { page, line: line.id, was: line.text, ...next }] : rest.length === old.length ? old : rest
    })
  const choose = (page: number, id: number) => {
    setCurrent(page)
    setChosen({ page, line: pages[page].lines.find((l) => l.id === id)! })
  }
  const close = () => {
    if (chosen) document.getElementById(`line-${chosen.line.id}`)?.focus()
    setChosen(null)
  }

  const page = pages[current]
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
            onCurrentChange={(i) => (setCurrent(i), setChosen(null))}
            overlay={
              geoms &&
              page.lines.map((line) => (
                <LineButton
                  key={line.id}
                  line={line}
                  g={geoms[current]}
                  text={find(current, line.id)?.text ?? line.text}
                  changed={!!find(current, line.id)}
                  active={chosen?.page === current && chosen.line.id === line.id}
                  onClick={() => choose(current, line.id)}
                />
              ))
            }
          />
        </div>
        <p className="text-sm text-slate-600" role="status">
          {now.waiting ? 'Updating the page…'
          : !page.lines.length ? `No text on this page can be edited. ${SCAN}`
          : `Click a line of text to edit it.${page.left_out ? ' Some text on this page can’t be edited, because of how this PDF was made.' : ''}`}
        </p>
      </section>

      <section id="edit-panel" tabIndex={-1} aria-label="Editing" className="flex min-w-0 flex-col gap-5">
        {card}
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
            <h2 className="font-semibold text-slate-900">Changes ({changes.length})</h2>
            <div className="flex gap-1">
              <button type="button" className={btn} onClick={undo} disabled={!canUndo}>Undo</button>
              <button type="button" className={btn} onClick={redo} disabled={!canRedo}>Redo</button>
            </div>
          </div>
          {now.error && !now.waiting && (
            <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {now.error} The last change isn’t shown on the page.
            </p>
          )}
          {!changes.length && <p className="mt-2 text-sm text-slate-600">Nothing changed yet.</p>}
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {changes.map((c) => (
              <ChangeItem
                key={`${c.page}-${c.line}`}
                change={c}
                note={now.waiting ? undefined : now.notes.find((n) => n.page === c.page && n.line === c.line)}
                onEdit={() => choose(c.page, c.line)}
                onFit={() => set((old) => old.map((x) => (x === c ? { ...c, fit: true } : x)))}
                onBack={() => set((old) => old.filter((x) => x !== c))}
              />
            ))}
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
          blocker={!changes.length ? 'Change a line of text first.' : now.waiting ? 'Updating the page…' : now.data ? null : 'Undo or correct the last change first.'}
          run={async () => ({ name: `${baseName(stem)}.pdf`, data: now.data!, type: 'application/pdf', message: `Saved with ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}.` })}
        />
      </section>
    </div>
  )
}

function LineButton({ line, g, text, changed, active, onClick }: { line: TextLine; g: PageGeometry; text: string; changed: boolean; active: boolean; onClick: () => void }) {
  const [x0, y0, x1, y1] = line.box
  const [w, h] = [x1 - x0 + 3, y1 - y0 + 3]
  const size = viewSize(g, 1)
  const v = rectToView(g, 1, { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ...(g.rotation % 180 ? { w: h, h: w } : { w, h }) })
  const pct = (a: number, of: number) => `${(a / of) * 100}%`
  return (
    <button
      type="button"
      id={`line-${line.id}`}
      aria-label={text ? `Edit: ${text}` : `Edit deleted line: ${line.text}`}
      onClick={onClick}
      className={`pointer-events-auto absolute cursor-text rounded-sm hover:bg-accent/15 focus-visible:bg-accent/15 ${active ? 'bg-accent/15 ring-2 ring-accent' : changed ? 'ring-1 ring-amber-600' : 'ring-accent/40 hover:ring-1'}`}
      style={{ left: pct(v.left, size.width), top: pct(v.top, size.height), width: pct(v.width, size.width), height: pct(v.height, size.height) }}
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
      {note?.font && <p className="mt-1 text-slate-600">A similar font is used, because the original isn’t on this computer or lacks a letter you typed.</p>}
      <div className="mt-1 flex gap-4">
        <button type="button" onClick={onEdit} className="font-medium text-accent underline">Edit again</button>
        <button type="button" onClick={onBack} className="font-medium text-accent underline">Put back</button>
      </div>
    </li>
  )
}
