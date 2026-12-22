import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type UniqueIdentifier } from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useEffectEvent, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { PageThumb } from '../../components/PageThumb'
import { PdfViewer } from '../../components/PdfViewer'
import { SingleFileGate } from '../../components/SingleFileGate'
import { buildPdf } from '../../lib/exportPdf'
import { useHistory } from '../../lib/history'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, formatBytes } from '../../lib/names'
import { duplicatePages, movePage, moveSelected, pagesOf, removePages, rotatePages, type PageRef } from '../../lib/pages'
import { formatSequence } from '../../lib/ranges'

export default function OrganizeTool() {
  return <SingleFileGate>{(source, change) => <OrganizeWorkspace source={source} change={change} />}</SingleFileGate>
}

const plural = (n: number, word = 'page') => `${n} ${word}${n === 1 ? '' : 's'}`

function OrganizeWorkspace({ source, change }: { source: PdfSource; change: ReactNode }) {
  const initial = useMemo(() => pagesOf(source.id, source.pageCount), [source])
  const history = useHistory<PageRef[]>(initial)
  const pages = history.state
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [currentId, setCurrentId] = useState(initial[0].id)
  const [anchor, setAnchor] = useState<string | null>(null)
  const [customStem, setCustomStem] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [trayOpen, setTrayOpen] = useState(true)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  // Selection survives undo/redo only for pages that still exist.
  const position = new Map(pages.map((p, i) => [p.id, i]))
  const selected = new Set([...picked].filter((id) => position.has(id)))
  const currentIndex = position.get(currentId) ?? Math.min(pages.length - 1, 0)
  const current = pages[currentIndex]
  const targets = selected.size ? selected : current ? new Set([current.id]) : new Set<string>()
  const firstSeen = new Set<string>()
  const isCopy = new Map(pages.map((p) => {
    const key = `${p.sourceId}:${p.index}`
    const copy = firstSeen.has(key)
    firstSeen.add(key)
    return [p.id, copy]
  }))
  const stem = customStem ?? `${baseName(source.name)}_organized`
  const rotatedCount = pages.filter((p) => p.rotation).length

  function apply(label: string, fn: (pages: PageRef[]) => PageRef[]) {
    history.set(fn)
    setAnnouncement(label)
  }

  const n = targets.size
  const rotate = (delta: 90 | -90) =>
    apply(`Rotated ${plural(n)} ${delta > 0 ? 'right' : 'left'}.`, (ps) => rotatePages(ps, targets, delta))
  const duplicate = () => apply(`Duplicated ${plural(n)}. Copies are placed right after the originals.`, (ps) => duplicatePages(ps, targets))
  const canMove = (dir: -1 | 1) => moveSelected(pages, targets, dir) !== pages
  const move = (dir: -1 | 1) => apply(`Moved ${plural(n)} ${dir < 0 ? 'earlier' : 'later'}.`, (ps) => moveSelected(ps, targets, dir))

  function remove() {
    // Keep the preview on the nearest surviving page.
    const after = pages.slice(currentIndex).find((p) => !targets.has(p.id))
    const before = pages.slice(0, currentIndex).reverse().find((p) => !targets.has(p.id))
    const next = after ?? before
    apply(
      next ? `Deleted ${plural(n)}. ${plural(pages.length - n)} left.` : 'Deleted all pages. Undo to bring them back.',
      (ps) => removePages(ps, targets),
    )
    setPicked(new Set())
    if (!next) return
    setCurrentId(next.id)
    // If focus was on a deleted page, move it to the page now shown so keyboard users keep their place.
    if (document.activeElement?.closest('[data-page-rail]')) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-page-id="${next.id}"]`)?.focus())
    }
  }

  function undo() {
    if (!history.canUndo) return
    history.undo()
    setAnnouncement('Undone.')
  }
  function redo() {
    if (!history.canRedo) return
    history.redo()
    setAnnouncement('Redone.')
  }

  function clickPage(e: MouseEvent<HTMLElement>, id: string) {
    // Safari doesn't focus buttons on click; focus explicitly so Delete and shortcuts act on this page.
    // preventScroll: the page is already visible, and a late scroll would move what's under the pointer.
    e.currentTarget.focus({ preventScroll: true })
    setCurrentId(id)
    if (e.shiftKey && anchor && position.has(anchor)) {
      const [a, b] = [position.get(anchor)!, position.get(id)!].sort((x, y) => x - y)
      setPicked(new Set(pages.slice(a, b + 1).map((p) => p.id)))
      return
    }
    setAnchor(id)
    if (e.ctrlKey || e.metaKey) toggle(id)
    else setPicked(new Set([id]))
  }

  function toggle(id: string) {
    setPicked((cur) => {
      const next = new Set([...cur].filter((x) => position.has(x)))
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const from = position.get(String(active.id))!
    const to = position.get(String(over.id))!
    apply(`Moved page to position ${to + 1} of ${pages.length}.`, (ps) => movePage(ps, from, to))
  }

  // On window, so shortcuts still work after the focused page is deleted.
  const onKeyDown = useEffectEvent((e: globalThis.KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      redo()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && target.closest('[data-page-rail]') && pages.length) {
      e.preventDefault()
      remove()
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  async function run(): Promise<ExportResult> {
    const name = `${baseName(stem)}.pdf`
    const data = await buildPdf(pages, new Map([[source.id, source.bytes]]))
    return { name, data, type: 'application/pdf', message: `Saved ${plural(pages.length)} to ${name}.` }
  }

  const btn =
    'flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:text-slate-700'
  const none = pages.length === 0

  return (
    <div
      className="grid grid-cols-1 gap-4 [grid-template-areas:'rail'_'actions'_'preview'_'export'] lg:h-[max(36rem,calc(100dvh-13rem))] lg:grid-cols-[11rem_minmax(0,1fr)_20rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:[grid-template-areas:'rail_preview_actions'_'rail_preview_export']"
    >
      {/* Thumbnail rail (desktop) / collapsible tray (mobile) */}
      <section aria-labelledby="rail-heading" className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white [grid-area:rail]">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
          <h2 id="rail-heading" className="text-sm font-semibold text-slate-900">
            {plural(pages.length)}
          </h2>
          <button type="button" onClick={() => setTrayOpen((o) => !o)} aria-expanded={trayOpen} aria-controls="page-rail" className="text-sm font-medium text-accent lg:hidden">
            {trayOpen ? 'Hide' : 'Show'}
          </button>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={dragA11y(pages)}>
          <SortableContext items={pages.map((p) => p.id)} strategy={rectSortingStrategy}>
            <ol
              id="page-rail"
              data-page-rail
              aria-label="Pages in new order"
              className={`${trayOpen ? 'flex' : 'hidden'} min-h-0 flex-1 gap-2 overflow-x-auto p-2 lg:flex lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto`}
            >
              {pages.map((p, i) => (
                <RailItem
                  key={p.id}
                  page={p}
                  pdf={source.pdf}
                  position={i}
                  count={pages.length}
                  copy={isCopy.get(p.id)!}
                  current={p.id === current?.id}
                  selected={selected.has(p.id)}
                  onClick={(e) => clickPage(e, p.id)}
                  onToggle={() => toggle(p.id)}
                />
              ))}
              {none && <li className="p-3 text-sm text-slate-500">All pages deleted.</li>}
            </ol>
          </SortableContext>
        </DndContext>
      </section>

      {/* Actions */}
      <section aria-labelledby="actions-heading" className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 [grid-area:actions]">
        <div>
          <p className="truncate text-sm font-medium text-slate-900">{source.name}</p>
          <p className="text-xs text-slate-500">
            {plural(source.pageCount)} originally · {formatBytes(source.size)} · {change}
          </p>
        </div>
        <h2 id="actions-heading" className="text-sm font-semibold text-slate-900">
          {none ? 'No pages' : selected.size > 1 ? `${selected.size} pages selected` : `Page ${currentIndex + 1} selected`}
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} disabled={none} onClick={() => rotate(-90)}>
            ↺ Rotate left
          </button>
          <button type="button" className={btn} disabled={none} onClick={() => rotate(90)}>
            ↻ Rotate right
          </button>
          <button type="button" className={btn} disabled={!canMove(-1)} onClick={() => move(-1)}>
            ↑ Move earlier
          </button>
          <button type="button" className={btn} disabled={!canMove(1)} onClick={() => move(1)}>
            ↓ Move later
          </button>
          <button type="button" className={btn} disabled={none} onClick={duplicate}>
            ⧉ Duplicate
          </button>
          <button type="button" className={`${btn} hover:!border-red-400 hover:!text-red-700`} disabled={none} onClick={remove}>
            ✕ Delete
          </button>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <button type="button" className="font-medium text-accent disabled:text-slate-400" disabled={none || selected.size === pages.length} onClick={() => setPicked(new Set(pages.map((p) => p.id)))}>
            Select all
          </button>
          <span aria-hidden="true" className="text-slate-300">|</span>
          <button type="button" className="font-medium text-accent disabled:text-slate-400" disabled={selected.size === 0} onClick={() => setPicked(new Set())}>
            Clear selection
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-3">
          <button type="button" className={btn} disabled={!history.canUndo} onClick={undo} aria-keyshortcuts="Control+Z">
            Undo
          </button>
          <button type="button" className={btn} disabled={!history.canRedo} onClick={redo} aria-keyshortcuts="Control+Y">
            Redo
          </button>
        </div>
        <p className="text-xs text-slate-500">Ctrl/⌘-click or Shift-click to select several pages, or use the checkboxes. Delete removes the selected pages.</p>
      </section>

      {/* Preview */}
      <section aria-label="Preview" className="min-h-[60vh] [grid-area:preview] lg:min-h-0">
        {current ? (
          <PdfViewer
            pages={pages.map((p) => ({ pdf: source.pdf, index: p.index, rotation: p.rotation }))}
            current={currentIndex}
            onCurrentChange={(i) => {
              setCurrentId(pages[i].id)
              setPicked(new Set([pages[i].id]))
              setAnchor(pages[i].id)
            }}
          />
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            All pages are deleted. Use Undo to bring them back.
          </div>
        )}
      </section>

      {/* Result + export */}
      <div className="flex flex-col gap-3 [grid-area:export] lg:min-h-0 lg:overflow-y-auto">
        <ExportPanel
          key={history.rev}
          summary={
            none ? (
              'The result has no pages.'
            ) : (
              <>
                <p>
                  Result: {plural(pages.length)}
                  {rotatedCount > 0 && `, ${rotatedCount} rotated`}
                </p>
                <p className="mt-1 break-words">
                  Original page order: <span className="text-slate-800">{formatSequence(pages.map((p) => p.index + 1))}</span>
                </p>
              </>
            )
          }
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomStem}
          suffix=".pdf"
          action="Save and download"
          blocker={none ? 'A PDF needs at least one page. Undo to restore deleted pages.' : null}
          run={run}
        />
        {source.notes.length > 0 && (
          <ul className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {source.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>

      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  )
}

type RailItemProps = {
  page: PageRef
  pdf: PdfSource['pdf']
  position: number
  count: number
  copy: boolean
  current: boolean
  selected: boolean
  onClick: (e: MouseEvent<HTMLElement>) => void
  onToggle: () => void
}

function describe(page: PageRef, position: number, copy: boolean) {
  const details = [`original page ${page.index + 1}`]
  if (page.rotation) details.push(`rotated ${page.rotation}°`)
  if (copy) details.push('copy')
  return `Page ${position + 1} (${details.join(', ')})`
}

function RailItem({ page, pdf, position, count, copy, current, selected, onClick, onToggle }: RailItemProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: page.id })
  const label = describe(page, position, copy)
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`relative shrink-0 rounded-lg border-2 bg-white ${isDragging ? 'z-10 shadow-lg' : ''} ${
        current ? 'border-accent' : selected ? 'border-accent/50' : 'border-transparent'
      } ${selected ? 'bg-accent-soft/50' : ''}`}
    >
      <button type="button" data-page-id={page.id} onClick={onClick} aria-label={label} aria-current={current ? 'true' : undefined} className="flex w-full flex-col items-center gap-1 rounded-md p-1.5 pt-7">
        <PageThumb pdf={pdf} index={page.index} rotation={page.rotation} size={104} label="" />
        <span className="flex items-center gap-1 text-xs text-slate-600">
          <span className="font-medium text-slate-900">{position + 1}</span>
          {page.index !== position && <span>· p.{page.index + 1}</span>}
          {page.rotation !== 0 && <span>· {page.rotation}°</span>}
          {copy && <span className="rounded bg-slate-100 px-1">copy</span>}
        </span>
      </button>
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        aria-label={`Select ${label}`}
        className="absolute left-2 top-2 size-4 accent-accent"
      />
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${label}, position ${position + 1} of ${count}`}
        className="absolute right-1 top-1 flex size-7 cursor-grab touch-none items-center justify-center rounded text-slate-500 hover:bg-slate-100 active:cursor-grabbing"
      >
        <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden="true">
          <circle cx="7" cy="5" r="1.5" /><circle cx="13" cy="5" r="1.5" /><circle cx="7" cy="10" r="1.5" />
          <circle cx="13" cy="10" r="1.5" /><circle cx="7" cy="15" r="1.5" /><circle cx="13" cy="15" r="1.5" />
        </svg>
      </button>
    </li>
  )
}

function dragA11y(pages: PageRef[]) {
  const pos = (id: UniqueIdentifier) => `position ${pages.findIndex((p) => p.id === id) + 1} of ${pages.length}`
  const name = (id: UniqueIdentifier) => {
    const p = pages.find((x) => x.id === id)
    return p ? `original page ${p.index + 1}` : 'Page'
  }
  type Arg = { active: { id: UniqueIdentifier }; over: { id: UniqueIdentifier } | null }
  return {
    screenReaderInstructions: {
      draggable: 'To reorder, press Space or Enter to pick up the page, use the arrow keys to move it, then press Space or Enter to drop it. Press Escape to cancel.',
    },
    announcements: {
      onDragStart: ({ active }: { active: { id: UniqueIdentifier } }) => `Picked up ${name(active.id)}, ${pos(active.id)}.`,
      onDragOver: ({ active, over }: Arg) => (over ? `${name(active.id)} is over ${pos(over.id)}.` : `${name(active.id)} is not over a position.`),
      onDragEnd: ({ active, over }: Arg) => (over ? `Dropped ${name(active.id)} at ${pos(over.id)}.` : `Dropped ${name(active.id)}.`),
      onDragCancel: ({ active }: { active: { id: UniqueIdentifier } }) => `Cancelled. ${name(active.id)} stays at ${pos(active.id)}.`,
    },
  }
}
