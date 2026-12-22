import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef, useState } from 'react'
import { Choice } from '../../components/Choice'
import { dragA11y } from '../../components/dragA11y'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FilePicker } from '../../components/FilePicker'
import { SourceError } from '../../components/SourceError'
import { imagesToPdf, layoutImage, type LayoutOptions, type Margin, type Orientation, type PageSize } from '../../lib/imagesToPdf'
import { baseName, formatBytes } from '../../lib/names'
import { readPageImage, type PageImage } from '../../lib/pageImage'

type Entry =
  | { key: string; file: File; status: 'loading' }
  | { key: string; file: File; status: 'ready'; image: PageImage; url: string }
  | { key: string; file: File; status: 'error'; error: string }

const SIZES: { id: PageSize; label: string }[] = [
  { id: 'a4', label: 'A4' },
  { id: 'letter', label: 'Letter' },
  { id: 'fit', label: 'Fit to image' },
]
const ORIENTATIONS: { id: Orientation; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'landscape', label: 'Landscape' },
]
const MARGIN_CHOICES: { id: Margin; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'small', label: 'Small' },
  { id: 'large', label: 'Large' },
]

export default function ImagesTool() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [options, setOptions] = useState<LayoutOptions>({ size: 'a4', orientation: 'auto', margin: 'small' })
  const [selected, setSelected] = useState<string | null>(null)
  const [customName, setCustomName] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  // Keys still in the list, and object URLs to revoke: async loads check `live` so removed images aren't added back.
  const live = useRef(new Map<string, string | null>())

  useEffect(() => {
    const urls = live.current
    return () => {
      urls.forEach((url) => url && URL.revokeObjectURL(url))
      urls.clear() // stops loads still waiting
    }
  }, [])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const ready = entries.filter((e) => e.status === 'ready')
  const loading = entries.some((e) => e.status === 'loading')
  const failed = entries.some((e) => e.status === 'error')
  const stem = customName ?? (entries.length ? baseName(entries[0].file.name.replace(/\.(jpe?g|png)$/i, '')) : 'images')
  const blocker = loading ? 'Wait for all images to finish loading.' : failed ? 'Remove the images with errors first.' : !ready.length ? 'Add at least one image.' : null
  const preview = ready.find((e) => e.key === selected) ?? ready[0]
  const changed = () => setVersion((v) => v + 1)

  function add(files: File[]) {
    const added = files.map((file) => ({ key: crypto.randomUUID(), file, status: 'loading' as const }))
    setEntries((es) => [...es, ...added])
    changed()
    setAnnouncement(`Added ${files.length} ${files.length === 1 ? 'image' : 'images'}.`)
    for (const { key } of added) live.current.set(key, null)
    void load(added)
  }

  /** One at a time: a decoded scan takes tens of MB, so many at once could run out of memory. */
  async function load(added: { key: string; file: File }[]) {
    for (const { key, file } of added) {
      if (!live.current.has(key)) continue // removed while waiting
      let entry: Entry
      try {
        const image = await readPageImage(file)
        if (!live.current.has(key)) continue
        const url = URL.createObjectURL(image.kind === 'jpeg' ? new Blob([image.bytes as BlobPart], { type: 'image/jpeg' }) : file.slice(0, file.size, 'image/png'))
        live.current.set(key, url)
        entry = { key, file, status: 'ready', image, url }
      } catch (err) {
        entry = { key, file, status: 'error', error: err instanceof Error ? err.message : "This image couldn't be read." }
      }
      setEntries((es) => es.map((e) => (e.key === key ? entry : e)))
    }
  }

  function remove(key: string) {
    const entry = entries.find((e) => e.key === key)
    const url = live.current.get(key)
    if (url) URL.revokeObjectURL(url)
    live.current.delete(key)
    setEntries((es) => es.filter((e) => e.key !== key))
    changed()
    if (entry) setAnnouncement(`Removed ${entry.file.name}.`)
  }

  function reorder(from: number, to: number) {
    if (to < 0 || to >= entries.length) return
    setEntries((es) => arrayMove(es, from, to))
    changed()
    setAnnouncement(`Moved ${entries[from].file.name} to position ${to + 1} of ${entries.length}.`)
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    reorder(
      entries.findIndex((e) => e.key === active.id),
      entries.findIndex((e) => e.key === over.id),
    )
  }

  function setOption<K extends keyof LayoutOptions>(key: K, value: LayoutOptions[K]) {
    setOptions((o) => ({ ...o, [key]: value }))
    changed()
  }

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const images = entries.flatMap((e) => (e.status === 'ready' ? [e.image] : []))
    const name = `${baseName(stem)}.pdf`
    const data = await imagesToPdf(images, options, signal, progress)
    return { name, data, type: 'application/pdf', message: `Saved ${images.length} ${images.length === 1 ? 'page' : 'pages'} as ${name}.` }
  }

  if (!entries.length) {
    return (
      <>
        <FilePicker onFiles={add} kind="image" />
        <p className="sr-only" role="status">{announcement}</p>
      </>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section aria-labelledby="images-heading" className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="images-heading" className="font-semibold text-slate-900">
            Images in page order
          </h2>
          <FilePicker onFiles={add} kind="image" compact />
        </div>
        <p className="text-sm text-slate-600">Each image becomes one page. Drag the handle, or use the arrow buttons, to change the order.</p>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={dragA11y(entries.map((e) => ({ id: e.key, name: e.file.name })), 'image')}>
          <SortableContext items={entries.map((e) => e.key)} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col gap-2">
              {entries.map((entry, i) => (
                <ImageRow
                  key={entry.key}
                  entry={entry}
                  position={i}
                  count={entries.length}
                  selected={entry.key === preview?.key}
                  onSelect={() => setSelected(entry.key)}
                  onMove={(to) => reorder(i, to)}
                  onRemove={() => remove(entry.key)}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>

        <Choice legend="Page size" name="page-size" choices={SIZES} value={options.size} onChange={(v) => setOption('size', v)} />
        <Choice
          legend="Orientation"
          name="orientation"
          choices={ORIENTATIONS}
          value={options.orientation}
          onChange={(v) => setOption('orientation', v)}
          disabled={options.size === 'fit'}
          note={options.size === 'fit' ? 'With “Fit to image”, each page takes the shape of its image.' : 'Auto turns each page to match its image.'}
        />
        <Choice legend="Margins" name="margins" choices={MARGIN_CHOICES} value={options.margin} onChange={(v) => setOption('margin', v)} />
        <p className="text-sm text-slate-600">Images keep their proportions and are centred on the page.</p>

        <ExportPanel
          key={version}
          summary={`${ready.length} ${ready.length === 1 ? 'image' : 'images'} · ${ready.length} ${ready.length === 1 ? 'page' : 'pages'}`}
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomName}
          suffix=".pdf"
          action="Create PDF and download"
          blocker={blocker}
          run={run}
        />
        <p className="sr-only" role="status">
          {announcement}
        </p>
      </section>

      <section aria-label="Page preview" className="min-h-[60vh] lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        {preview ? (
          <PagePreview entry={preview} options={options} position={ready.indexOf(preview) + 1} />
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-300 text-sm text-slate-500">
            {loading ? 'Loading preview…' : 'No image to preview'}
          </div>
        )}
      </section>
    </div>
  )
}

/** The page as it will be exported: same layout function, drawn with CSS percentages. */
function PagePreview({ entry, options, position }: { entry: Extract<Entry, { status: 'ready' }>; options: LayoutOptions; position: number }) {
  const { page, image } = layoutImage(entry.image.width, entry.image.height, options)
  const pct = (n: number, of: number) => `${(n / of) * 100}%`
  return (
    <figure className="flex h-full flex-col items-center justify-center gap-3 rounded-xl bg-slate-100 p-4">
      <div
        data-testid="page-preview"
        className="relative max-h-full max-w-full bg-white shadow-md ring-1 ring-slate-200"
        style={{ aspectRatio: `${page.width} / ${page.height}`, height: page.height >= page.width ? 'min(100%, 70vh)' : undefined, width: page.width > page.height ? '100%' : undefined }}
      >
        <img
          src={entry.url}
          alt={`Page ${position}: ${entry.file.name}`}
          className="absolute"
          style={{
            left: pct(image.x, page.width),
            // PDF y counts from the bottom
            top: pct(page.height - image.y - image.height, page.height),
            width: pct(image.width, page.width),
            height: pct(image.height, page.height),
          }}
        />
      </div>
      <figcaption className="text-sm text-slate-600">
        Page {position} · {Math.round((page.width / 72) * 25.4)} × {Math.round((page.height / 72) * 25.4)} mm
      </figcaption>
    </figure>
  )
}

type RowProps = { entry: Entry; position: number; count: number; selected: boolean; onSelect: () => void; onMove: (to: number) => void; onRemove: () => void }

function ImageRow({ entry, position, count, selected, onSelect, onMove, onRemove }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: entry.key })
  const name = entry.file.name
  const iconBtn = 'flex size-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`relative rounded-xl border bg-white ${isDragging ? 'z-10 shadow-lg' : ''} ${selected ? 'border-accent ring-1 ring-accent' : 'border-slate-200'}`}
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
            <SourceError name={name} message={entry.error} onRemove={onRemove} />
          </div>
        ) : (
          <>
            <button type="button" onClick={onSelect} disabled={entry.status !== 'ready'} aria-pressed={selected} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left">
              {entry.status === 'ready' ? (
                <img src={entry.url} alt="" className="size-12 shrink-0 rounded border border-slate-200 bg-slate-50 object-contain" />
              ) : (
                <span className="flex size-12 shrink-0 items-center justify-center">
                  <span className="size-6 animate-spin rounded-full border-2 border-slate-300 border-t-accent" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{name}</span>
                <span className="block text-sm text-slate-500">
                  {entry.status === 'ready' ? `${entry.image.width} × ${entry.image.height} px · ${formatBytes(entry.file.size)}` : 'Loading…'}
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
    </li>
  )
}
