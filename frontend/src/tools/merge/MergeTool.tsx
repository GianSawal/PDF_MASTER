import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useState } from 'react'
import { dragA11y } from '../../components/dragA11y'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FilePicker } from '../../components/FilePicker'
import { PageThumb } from '../../components/PageThumb'
import { PdfViewer } from '../../components/PdfViewer'
import { SourceError } from '../../components/SourceError'
import { buildPdf } from '../../lib/exportPdf'
import { baseName, formatBytes, outputName } from '../../lib/names'
import { pagesOf } from '../../lib/pages'
import { useSources, type SourceEntry } from '../../lib/useSources'

export default function MergeTool() {
  const { entries, add, retry, remove, move } = useSources()
  const [selected, setSelected] = useState<string | null>(null)
  const [previewPage, setPreviewPage] = useState(0)
  const [customName, setCustomName] = useState<string | null>(null)
  const [version, setVersion] = useState(0) // bumps on every change; clears a stale export result
  const [announcement, setAnnouncement] = useState('')

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const ready = entries.filter((e) => e.status === 'ready')
  const loading = entries.some((e) => e.status === 'loading')
  const failed = entries.some((e) => e.status === 'error')
  const totalPages = ready.reduce((n, e) => n + e.source.pageCount, 0)
  const stem = customName ?? (entries.length ? baseName(outputName(entries[0].file.name, 'merged')) : 'merged')

  const blocker = loading
    ? 'Wait for all files to finish loading.'
    : failed
      ? 'Remove or retry the files with errors first.'
      : ready.length < 2
        ? 'Add at least two PDFs to merge.'
        : null

  const previewEntry = ready.find((e) => e.key === selected) ?? ready[0]
  const changed = () => setVersion((v) => v + 1)

  function onAdd(files: File[]) {
    add(files)
    changed()
    setAnnouncement(`Added ${files.length} ${files.length === 1 ? 'file' : 'files'}.`)
  }

  function reorder(from: number, to: number) {
    if (to < 0 || to >= entries.length) return
    move(from, to)
    changed()
    setAnnouncement(`Moved ${entries[from].file.name} to position ${to + 1} of ${entries.length}.`)
  }

  function onRemove(key: string) {
    const entry = entries.find((e) => e.key === key)
    remove(key)
    changed()
    if (entry) setAnnouncement(`Removed ${entry.file.name}.`)
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    reorder(
      entries.findIndex((e) => e.key === active.id),
      entries.findIndex((e) => e.key === over.id),
    )
  }

  async function merge(): Promise<ExportResult> {
    // The list as displayed right now is authoritative.
    const order = entries.filter((e) => e.status === 'ready')
    const pages = order.flatMap((e) => pagesOf(e.source.id, e.source.pageCount))
    const sources = new Map(order.map((e) => [e.source.id, e.source.bytes]))
    const name = `${baseName(stem)}.pdf`
    const data = await buildPdf(pages, sources)
    return { name, data, type: 'application/pdf', message: `Merged ${pages.length} pages into ${name}.` }
  }

  if (!entries.length) {
    return (
      <>
        <FilePicker onFiles={onAdd} />
        <p className="sr-only" role="status">{announcement}</p>
      </>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section aria-labelledby="files-heading" className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="files-heading" className="font-semibold text-slate-900">
            Files in merge order
          </h2>
          <FilePicker onFiles={onAdd} compact />
        </div>
        <p className="text-sm text-slate-600">Drag the handle, or use the arrow buttons, to change the order.</p>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={dragA11y(entries.map((e) => ({ id: e.key, name: e.file.name })))}>
          <SortableContext items={entries.map((e) => e.key)} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col gap-2">
              {entries.map((entry, i) => (
                <FileRow
                  key={entry.key}
                  entry={entry}
                  position={i}
                  count={entries.length}
                  selected={entry.key === previewEntry?.key}
                  onSelect={() => {
                    setSelected(entry.key)
                    setPreviewPage(0)
                  }}
                  onMove={(to) => reorder(i, to)}
                  onRemove={() => onRemove(entry.key)}
                  onRetry={() => retry(entry.key)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>

        <ExportPanel
          key={version}
          summary={`${ready.length} ${ready.length === 1 ? 'file' : 'files'} · ${totalPages} ${totalPages === 1 ? 'page' : 'pages'} in total`}
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomName}
          suffix=".pdf"
          action="Merge and download"
          blocker={blocker}
          run={merge}
        />
        <p className="sr-only" role="status">
          {announcement}
        </p>
      </section>

      <section aria-label="Preview" className="min-h-[60vh] lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        {previewEntry ? (
          <PdfViewer
            key={previewEntry.key}
            pages={Array.from({ length: previewEntry.source.pageCount }, (_, index) => ({ pdf: previewEntry.source.pdf, index, rotation: 0 }))}
            current={Math.min(previewPage, previewEntry.source.pageCount - 1)}
            onCurrentChange={setPreviewPage}
          />
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-300 text-sm text-slate-500">
            {loading ? 'Loading preview…' : 'No file to preview'}
          </div>
        )}
      </section>
    </div>
  )
}

type RowProps = {
  entry: SourceEntry
  position: number
  count: number
  selected: boolean
  onSelect: () => void
  onMove: (to: number) => void
  onRemove: () => void
  onRetry: () => void
}

function FileRow({ entry, position, count, selected, onSelect, onMove, onRemove, onRetry }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: entry.key })
  const name = entry.file.name
  const iconBtn = 'flex size-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`relative rounded-xl border bg-white ${isDragging ? 'z-10 shadow-lg' : ''} ${
        selected ? 'border-accent ring-1 ring-accent' : 'border-slate-200'
      }`}
    >
      <div className="flex items-center gap-2 p-2">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${name}, position ${position + 1} of ${count}`}
          className={`${iconBtn} cursor-grab touch-none active:cursor-grabbing`}
        >
          <svg viewBox="0 0 20 20" className="size-5" fill="currentColor" aria-hidden="true">
            <circle cx="7" cy="5" r="1.5" /><circle cx="13" cy="5" r="1.5" /><circle cx="7" cy="10" r="1.5" />
            <circle cx="13" cy="10" r="1.5" /><circle cx="7" cy="15" r="1.5" /><circle cx="13" cy="15" r="1.5" />
          </svg>
        </button>
        <span className="hidden w-5 text-center text-sm font-medium text-slate-500 sm:block" aria-hidden="true">
          {position + 1}
        </span>

        {entry.status === 'error' ? (
          <div className="min-w-0 flex-1">
            <SourceError name={name} message={entry.error} onRetry={entry.code === 'unknown' ? onRetry : undefined} onRemove={onRemove} />
          </div>
        ) : (
          <>
            <button type="button" onClick={onSelect} disabled={entry.status !== 'ready'} aria-pressed={selected} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left">
              {entry.status === 'ready' ? (
                <PageThumb pdf={entry.source.pdf} index={0} size={48} label={`First page of ${name}`} />
              ) : (
                <span className="flex size-12 shrink-0 items-center justify-center">
                  <span className="size-6 animate-spin rounded-full border-2 border-slate-300 border-t-accent" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{name}</span>
                <span className="block text-sm text-slate-500">
                  {entry.status === 'ready'
                    ? `${entry.source.pageCount} ${entry.source.pageCount === 1 ? 'page' : 'pages'} · ${formatBytes(entry.source.size)}`
                    : 'Loading…'}
                </span>
              </span>
            </button>
            <div className="flex shrink-0">
              <button type="button" className={iconBtn} onClick={() => onMove(position - 1)} disabled={position === 0} aria-label={`Move ${name} up`}>
                ↑
              </button>
              <button type="button" className={iconBtn} onClick={() => onMove(position + 1)} disabled={position === count - 1} aria-label={`Move ${name} down`}>
                ↓
              </button>
              <button type="button" className={`${iconBtn} hover:text-red-700`} onClick={onRemove} aria-label={`Remove ${name}`}>
                ✕
              </button>
            </div>
          </>
        )}
      </div>
      {entry.status === 'ready' && entry.source.notes.length > 0 && (
        <ul className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          {entry.source.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </li>
  )
}
