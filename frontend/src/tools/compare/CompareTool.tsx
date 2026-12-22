import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Choice } from '../../components/Choice'
import { FilePicker } from '../../components/FilePicker'
import { SourceError } from '../../components/SourceError'
import { comparePdfs, type PageResult } from '../../lib/compareText'
import type { PdfSource } from '../../lib/loadPdf'
import { formatBytes } from '../../lib/names'
import { formatRanges } from '../../lib/ranges'
import { useSources } from '../../lib/useSources'
import { VisualView } from './VisualView'

const VIEWS = [
  { id: 'text' as const, label: 'Text: words added and removed' },
  { id: 'visual' as const, label: 'Visual: how the pages look' },
]
const NAMES = { original: 'Original', revised: 'Revised' }
const count = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`

export default function CompareTool() {
  const a = useSources()
  const b = useSources()
  const [swapped, setSwapped] = useState(false)
  const slots = swapped ? [b, a] : [a, b]
  const [original, revised] = slots.map((s) => (s.entries[0]?.status === 'ready' ? s.entries[0].source : null))

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 items-center gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Slot title="Original" help="The earlier version" state={slots[0]} />
        <button
          type="button"
          onClick={() => setSwapped((s) => !s)}
          disabled={!a.entries.length && !b.entries.length}
          className="justify-self-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:text-slate-500 disabled:hover:border-slate-300"
        >
          <span aria-hidden="true">⇄ </span>Swap files
        </button>
        <Slot title="Revised" help="The later version" state={slots[1]} />
      </div>
      <p className="text-sm text-slate-600">
        Page 1 is compared with page 1, page 2 with page 2, and so on. The text view compares words only. Use the visual view for fonts, layout, pictures and scanned pages.
      </p>
      {original && revised && <Results key={`${original.id}|${revised.id}`} original={original} revised={revised} />}
    </div>
  )
}

function Slot({ title, help, state }: { title: string; help: string; state: ReturnType<typeof useSources> }) {
  const entry = state.entries[0]
  return (
    <section aria-label={`${title} file`} className="min-w-0">
      <h2 className="mb-2 font-semibold text-slate-900">
        {title} <span className="text-sm font-normal text-slate-600">{help}</span>
      </h2>
      {!entry ? (
        <FilePicker onFiles={(files) => state.add(files.slice(0, 1))} multiple={false} />
      ) : entry.status === 'error' ? (
        <SourceError name={entry.file.name} message={entry.error} onRetry={entry.code === 'unknown' ? () => state.retry(entry.key) : undefined} onRemove={() => state.remove(entry.key)} />
      ) : entry.status === 'loading' ? (
        <p role="status" className="text-slate-600">
          Opening {entry.file.name}…
        </p>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="truncate font-medium text-slate-900">{entry.source.name}</p>
          <p className="text-sm text-slate-600">
            {count(entry.source.pageCount, 'page')} · {formatBytes(entry.source.size)}
          </p>
          <button type="button" onClick={() => state.remove(entry.key)} aria-label={`Choose a different file: ${title}`} className="mt-1 text-sm font-medium text-accent underline">
            Choose a different file
          </button>
        </div>
      )}
    </section>
  )
}

function Results({ original, revised }: { original: PdfSource; revised: PdfSource }) {
  const [view, setView] = useState<'text' | 'visual'>('text')
  const [page, setPage] = useState<number | null>(null) // shared, so switching views stays on the page
  const showPage = (p: number) => {
    setPage(p)
    setView('visual')
  }
  return (
    <>
      <Choice legend="Compare by" name="view" choices={VIEWS} value={view} onChange={setView} />
      {/* Hidden, not removed: the text comparison goes on and is kept. */}
      <div hidden={view !== 'text'} className="flex flex-col gap-6 [&[hidden]]:hidden">
        <TextView original={original} revised={revised} page={page} onPage={setPage} onVisual={showPage} />
      </div>
      {view === 'visual' && <VisualView original={original} revised={revised} page={page ?? 0} onPage={setPage} />}
    </>
  )
}

type Shared = { page: number | null; onPage: (p: number) => void; /** Opens a page in the visual view. */ onVisual: (p: number) => void }

function TextView({ original, revised, ...shared }: { original: PdfSource; revised: PdfSource } & Shared) {
  const [results, setResults] = useState<PageResult[] | 'error' | null>(null)
  const [done, setDone] = useState(0)
  const total = Math.max(original.pageCount, revised.pageCount)
  useEffect(() => {
    const ac = new AbortController()
    comparePdfs(original.pdf, revised.pdf, ac.signal, (n) => !ac.signal.aborted && setDone(n)).then(
      (r) => r && setResults(r),
      () => !ac.signal.aborted && setResults('error'),
    )
    return () => ac.abort()
  }, [original.pdf, revised.pdf])

  if (results === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800">
        The text of these files couldn't be read. Try saving them again from the original app.
      </p>
    )
  }
  if (!results) {
    return (
      <div className="flex items-center gap-3 text-slate-600">
        <span className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-accent" aria-hidden="true" />
        <p role="status">Comparing text…</p>
        <p>
          Page {done} of {total}
        </p>
      </div>
    )
  }
  return <Report results={results} {...shared} />
}

function pageNote(r: PageResult): string | null {
  if (r.side !== 'both') return `Only the ${NAMES[r.side]} has this page, so there is nothing to compare it with.${r.noText.length ? ' It has no text.' : ''}`
  if (r.noText.length === 2) return 'Neither file has text on this page. It is blank or scanned.'
  if (r.noText.length) return `The ${NAMES[r.noText[0]]} has no text on this page. If it is a scan, the words can't be compared.`
  return null
}

const pageLabel = (r: PageResult) => (r.side !== 'both' ? `Only in ${NAMES[r.side]}` : r.changes ? count(r.changes, 'change') : 'No text')

function Report({ results, onPage, onVisual, ...shared }: { results: PageResult[] } & Shared) {
  // Pages worth a look: changed, in one file only, or without text.
  const listed = useMemo(() => results.filter((r) => r.changes || r.side !== 'both' || r.noText.length), [results])
  const changes = useMemo(() => results.flatMap((r) => Array.from({ length: r.changes }, (_, i) => ({ page: r.page, i }))), [results])
  const page = shared.page ?? listed[0]?.page ?? 0
  const [chosen, setAt] = useState(0)
  // Index in `changes`: the chosen one if it is on this page, else the page's first; -1: the page has none.
  const at = changes[chosen]?.page === page ? chosen : changes.findIndex((c) => c.page === page)
  const box = useRef<HTMLDivElement>(null)

  const moved = useRef(false) // the user chose a change or page; until then the window stays put

  useEffect(() => {
    const el = box.current
    if (!el) return
    const mark = el.querySelector('[data-current]')
    if (!mark) el.scrollTop = 0
    else el.scrollTop += mark.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3
    if (moved.current) mark?.scrollIntoView({ block: 'nearest' }) // the box itself may be below the screen
  }, [page, at])

  const go = (i: number) => {
    moved.current = true
    setAt(i)
    onPage(changes[i].page)
  }
  const openPage = (p: number) => {
    moved.current = true
    onPage(p)
    setAt(changes.findIndex((c) => c.page === p))
  }
  // From a page without changes, continue with the nearest change before or after it.
  const next = at >= 0 ? at + 1 : changes.findIndex((c) => c.page > page)
  const prev = at >= 0 ? at - 1 : changes.findLastIndex((c) => c.page < page)
  const canNext = next >= 0 && next < changes.length

  const paired = results.filter((r) => r.side === 'both')
  const changed = paired.filter((r) => r.changes).length
  const sum = (k: 'added' | 'removed') => results.reduce((n, r) => n + r[k], 0)
  const extra = results.filter((r) => r.side !== 'both')
  const noText = paired.filter((r) => r.noText.length)
  const pages = (rs: PageResult[]) => `${rs.length === 1 ? 'page' : 'pages'} ${formatRanges(rs.map((r) => r.page + 1))}`
  const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:text-slate-500 disabled:hover:border-slate-300'

  const r = results[page]
  const current = at >= 0 ? changes[at] : null
  const currentSegment = current?.page === page ? r.segments.flatMap((s, i) => (s.kind === 'change' ? [i] : []))[current.i] : -1
  const note = pageNote(r)

  return (
    <>
      <section aria-label="Summary" className="rounded-xl border border-slate-200 bg-white p-4">
        <p role="status" className="font-semibold text-slate-900">
          {changes.length ? `${count(changes.length, 'change')} on ${count(changed, 'page')}` : noText.length === paired.length ? 'No text to compare' : 'No text differences on the compared pages'}
        </p>
        <p className="text-sm text-slate-700">
          {count(paired.length, 'page')} compared · {count(sum('added'), 'word')} added · {count(sum('removed'), 'word')} removed
        </p>
        {(extra.length > 0 || noText.length > 0) && (
          <ul className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {extra.length > 0 && (
              <li>
                Not compared: {pages(extra)}, only in the {NAMES[extra[0].side as 'original' | 'revised']}. If a page was inserted or removed earlier in the file, every page after it is compared with the wrong page.
              </li>
            )}
            {noText.length > 0 && <li>No text in one or both files: {pages(noText)}. Use the visual view for scanned pages.</li>}
          </ul>
        )}
      </section>

      {listed.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <nav aria-label="Pages to check">
            <h2 className="mb-2 font-semibold text-slate-900">Pages to check</h2>
            <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto p-1 lg:max-h-[65vh]">
              {listed.map((l) => (
                <li key={l.page}>
                  <button
                    type="button"
                    onClick={() => openPage(l.page)}
                    aria-current={l.page === page ? 'page' : undefined}
                    className={`flex w-full justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${l.page === page ? 'border-accent bg-accent-soft font-medium' : 'border-slate-200 bg-white hover:border-slate-400'}`}
                  >
                    <span>Page {l.page + 1}</span>
                    <span className="text-slate-700">{pageLabel(l)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <section aria-label="Differences" className="min-w-0 rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
              <h2 className="mr-auto font-semibold text-slate-900">Page {page + 1}</h2>
              {changes.length > 0 && (
                <>
                  <span role="status" className="text-sm text-slate-700">
                    {current && `Change ${at + 1} of ${changes.length}`}
                  </span>
                  <button type="button" className={button} disabled={prev < 0} onClick={() => go(prev)}>
                    Previous change
                  </button>
                  <button type="button" className={button} disabled={!canNext} onClick={() => go(next)}>
                    Next change
                  </button>
                </>
              )}
            </div>
            <p className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-3 text-sm text-slate-700">
              <span>
                <del className={DEL}>− removed</del> only in the Original
              </span>
              <span>
                <ins className={INS}>+ added</ins> only in the Revised
              </span>
            </p>
            {note && <p className="mx-4 mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
            {!note && !r.changes && <p className="mx-4 mt-3 text-sm text-slate-700">The words on this page are the same in both files.</p>}
            <button type="button" onClick={() => onVisual(page)} className="mx-4 mt-3 text-sm font-medium text-accent underline">
              See page {page + 1} in the visual view
            </button>
            <div ref={box} tabIndex={0} role="region" aria-label={`Text of page ${page + 1}`} className="relative max-h-[60vh] overflow-y-auto px-4 py-3 leading-7 break-words whitespace-pre-line text-slate-800">
              {r.segments.map((s, i) => {
                if (s.kind === 'same') return <span key={i}>{s.text} </span>
                const here = i === currentSegment
                return (
                  <Fragment key={i}>
                    <span data-change data-current={here || undefined} className={here ? 'rounded outline-2 outline-offset-2 outline-accent' : ''}>
                      {s.removed && (
                        <del className={DEL}>
                          <span className="sr-only">Removed: </span>
                          <span aria-hidden="true">− </span>
                          {s.removed}
                        </del>
                      )}
                      {s.removed && s.added && ' '}
                      {s.added && (
                        <ins className={INS}>
                          <span className="sr-only">Added: </span>
                          <span aria-hidden="true">+ </span>
                          {s.added}
                        </ins>
                      )}
                    </span>{' '}
                  </Fragment>
                )
              })}
            </div>
          </section>
        </div>
      )}
    </>
  )
}

const DEL = 'rounded bg-red-100 px-1 text-red-900 line-through'
const INS = 'rounded bg-green-100 px-1 text-green-900 underline'
