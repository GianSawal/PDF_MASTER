import interUrl from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?url'
import tinosUrl from '@expo-google-fonts/tinos/400Regular/Tinos_400Regular.ttf?url'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Choice } from '../../components/Choice'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { MarkOverlay } from '../../components/MarkOverlay'
import { PageTarget } from '../../components/PageTarget'
import { PdfViewer } from '../../components/PdfViewer'
import { SingleFileGate } from '../../components/SingleFileGate'
import { FONT_SIZES, hasOverlap, MAX_SLOT_TEXT, pageMarks, SLOTS, type Edge, type HeaderFooterOptions, type SlotId, type SlotTexts } from '../../lib/headerFooter'
import type { PdfSource } from '../../lib/loadPdf'
import { addMarks, missingChars } from '../../lib/marks'
import { baseName, outputName } from '../../lib/names'
import { formatRanges } from '../../lib/ranges'
import { useFont } from '../../lib/useFont'
import { useGeometries } from '../../lib/useGeometries'
import { usePageTarget } from '../../lib/usePageTarget'

const FONTS = [
  { id: 'sans' as const, label: 'Sans (Inter)', url: interUrl },
  { id: 'serif' as const, label: 'Serif (Times style)', url: tinosUrl },
]
const EDGES: { id: Edge; label: string }[] = [
  { id: 'small', label: '¼ inch' },
  { id: 'normal', label: '½ inch' },
  { id: 'large', label: '1 inch' },
]
const TOKENS = [
  { token: '{n}', label: 'Page number' },
  { token: '{total}', label: 'Total pages' },
]

/** Settings live above the file gate, so they survive choosing a different PDF. */
export default function PageNumbersTool() {
  const [texts, setTexts] = useState<SlotTexts>({ hl: '', hc: '', hr: '', fl: '', fc: 'Page {n} of {total}', fr: '' })
  const [active, setActive] = useState<SlotId>('fc') // last field used: where the insert buttons write
  const [fontId, setFontId] = useState<'sans' | 'serif'>('sans')
  const [size, setSize] = useState(10)
  const [edge, setEdge] = useState<Edge>('normal')
  const [startText, setStartText] = useState('1')
  const inputs = useRef<Partial<Record<SlotId, HTMLInputElement | null>>>({})
  const font = useFont(FONTS.find((f) => f.id === fontId)!.url)

  const start = /^\d{1,6}$/.test(startText.trim()) ? Number(startText) : null
  const missing = useMemo(() => (font instanceof Uint8Array ? missingChars(font, Object.values(texts).join('')) : []), [font, texts])
  const blocker =
    font === 'error' ? "The font couldn't be loaded. Reload the page and try again."
    : !font ? 'Loading the font…'
    : !Object.values(texts).some((t) => t.trim()) ? 'Fill in at least one header or footer.'
    : missing.length ? 'Remove the characters the font can’t show.'
    : start === null ? 'Enter a whole number to start from, 0 or more.'
    : null
  const options = useMemo(
    (): HeaderFooterOptions | null => (font instanceof Uint8Array && !missing.length && start !== null ? { texts, font, size, edge, start } : null),
    [font, missing.length, start, texts, size, edge],
  )

  /** Puts a token at the cursor of the last used field. */
  function insert(token: string) {
    const el = inputs.current[active]!
    const [a, b] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length]
    const next = el.value.slice(0, a) + token + el.value.slice(b)
    if (next.length > MAX_SLOT_TEXT) return
    setTexts((t) => ({ ...t, [active]: next }))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(a + token.length, a + token.length)
    })
  }

  const activeName = SLOTS.find((s) => s.id === active)!.name
  const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2'

  const settings = (
    <>
      <fieldset aria-describedby="slot-help">
        <legend className="mb-2 font-semibold text-slate-900">Header and footer text</legend>
        <div className="flex flex-col gap-2">
          {SLOTS.map((s) => (
            <label key={s.id} className="flex items-center gap-3 text-sm">
              <span className="w-28 shrink-0 text-slate-700">{s.name}</span>
              <input
                ref={(el) => {
                  inputs.current[s.id] = el
                }}
                value={texts[s.id]}
                maxLength={MAX_SLOT_TEXT}
                onFocus={() => setActive(s.id)}
                onChange={(e) => setTexts((t) => ({ ...t, [s.id]: e.target.value }))}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-700">Insert in {activeName.toLowerCase()}:</span>
          {TOKENS.map((t) => (
            <button key={t.token} type="button" onClick={() => insert(t.token)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium hover:border-accent hover:text-accent">
              {t.label}
            </button>
          ))}
        </div>
        <p id="slot-help" className="mt-2 text-sm text-slate-600">
          {'{n}'} becomes the page's number. {'{total}'} is the number of pages in the whole file, including pages that get no number.
        </p>
        {missing.length > 0 && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            This font can't show: {missing.join(' ')}. Remove {missing.length === 1 ? 'it' : 'them'} to continue.
          </p>
        )}
      </fieldset>

      <Choice legend="Font" name="font" choices={FONTS} value={fontId} onChange={setFontId} />

      <div className="grid grid-cols-2 gap-4">
        <label className="font-semibold text-slate-900">
          Font size
          <select value={size} onChange={(e) => setSize(Number(e.target.value))} className={`${field} font-normal`}>
            {FONT_SIZES.map((s) => (
              <option key={s} value={s}>
                {s} pt
              </option>
            ))}
          </select>
        </label>
        <label className="font-semibold text-slate-900">
          Start numbering at
          <input type="number" min={0} max={999999} value={startText} onChange={(e) => setStartText(e.target.value)} aria-invalid={start === null} className={`${field} font-normal`} />
        </label>
      </div>

      <Choice legend="Distance from page edge" name="edge" choices={EDGES} value={edge} onChange={setEdge} />
    </>
  )

  const settingsKey = [...Object.values(texts), fontId, size, edge, startText].join('|')
  return (
    <SingleFileGate>{(source, change) => <Workspace source={source} change={change} settings={settings} settingsKey={settingsKey} options={options} blocker={blocker} />}</SingleFileGate>
  )
}

function Workspace(props: { source: PdfSource; change: ReactNode; settings: ReactNode; settingsKey: string; options: HeaderFooterOptions | null; blocker: string | null }) {
  const { source, change, settings, settingsKey, options } = props
  const [current, setCurrent] = useState(0)
  const [customStem, setCustomStem] = useState<string | null>(null)
  const geoms = useGeometries(source)
  const n = source.pageCount
  const target = usePageTarget(n)
  const viewerPages = useMemo(() => Array.from({ length: n }, (_, index) => ({ pdf: source.pdf, index, rotation: 0 })), [source.pdf, n])

  const { pages } = target
  const first = pages[0] ?? 0
  const pagesKey = pages.join()
  const marks = useMemo(
    () => (options && geoms ? (pagesKey ? pagesKey.split(',').map(Number) : []).map((page) => ({ page, marks: pageMarks(geoms[page], page - first, n, options) })) : []),
    [options, geoms, pagesKey, first, n],
  )
  const crowded = useMemo(() => marks.filter((p) => hasOverlap(p.marks)).map((p) => p.page + 1), [marks])
  const shown = marks.find((p) => p.page === current)

  const blocker = props.blocker ?? target.error ?? (geoms ? null : 'Checking page sizes…')
  const stem = customStem ?? baseName(outputName(source.name, 'numbered'))
  const last = pages[pages.length - 1] ?? 0
  const usesNumber = !!options && Object.values(options.texts).some((t) => /\{n\}/i.test(t))

  async function run(): Promise<ExportResult> {
    const data = await addMarks(
      source.bytes,
      marks.flatMap((p) => p.marks.map((m) => ({ id: `${p.page}-${m.slot}`, page: p.page, art: m.art, rect: m.rect }))),
    )
    const name = `${baseName(stem)}.pdf`
    return { name, data, type: 'application/pdf', message: `Updated ${pages.length} ${pages.length === 1 ? 'page' : 'pages'} in ${name}.` }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Preview" className="flex flex-col gap-2 lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        <div className="min-h-0 flex-1">
          <PdfViewer
            pages={viewerPages}
            current={current}
            onCurrentChange={setCurrent}
            overlay={shown && geoms ? shown.marks.map((m) => <MarkOverlay key={m.slot} g={geoms[current]} art={m.art} rect={m.rect} />) : null}
          />
        </div>
        <p className="min-h-5 text-sm text-slate-600" aria-live="polite">
          {pages.length > 0 && !pages.includes(current) && `Page ${current + 1} gets no header or footer.`}
        </p>
      </section>

      <section aria-label="Header and footer options" className="flex flex-col gap-5">
        <FileCard source={source} change={change} />
        {settings}
        <div>
          <PageTarget id="numbers" label="Pages to number" state={target} />
          {usesNumber && pages.length > 0 && (
            <p className="mt-2 text-sm text-slate-600">
              Page {first + 1} shows number {options.start}
              {last > first && `; page ${last + 1} shows ${options.start + last - first}`}.
            </p>
          )}
        </div>

        {crowded.length > 0 && (
          <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Texts run into each other on {crowded.length === 1 ? 'page' : 'pages'} {formatRanges(crowded)}. Shorten them, use a smaller font, or move one to another position.
          </p>
        )}

        <ExportPanel
          key={`${settingsKey}|${target.key}`}
          summary="The text is added on top of the page. Existing headers and footers stay, so check the preview for overlaps."
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomStem}
          suffix=".pdf"
          action="Add to PDF and download"
          blocker={blocker}
          run={run}
        />
      </section>
    </div>
  )
}
