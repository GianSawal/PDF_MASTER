import interBoldUrl from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?url'
import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { Choice } from '../../components/Choice'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { MarkOverlay } from '../../components/MarkOverlay'
import { PageTarget } from '../../components/PageTarget'
import { PdfViewer } from '../../components/PdfViewer'
import { SingleFileGate } from '../../components/SingleFileGate'
import type { PdfSource } from '../../lib/loadPdf'
import { addMarks, missingChars, textWidthFor, type MarkArt } from '../../lib/marks'
import { baseName, outputName } from '../../lib/names'
import { readUpload, type SignatureImage } from '../../lib/signatureImage'
import { cleanStampText } from '../../lib/stamp'
import { useFont } from '../../lib/useFont'
import { useGeometries } from '../../lib/useGeometries'
import { usePageTarget } from '../../lib/usePageTarget'
import { ANCHORS, MAX_WATERMARK_TEXT, WATERMARK_COLORS, WATERMARK_PRESETS, watermarkRect, type WatermarkLayout } from '../../lib/watermark'

type Kind = (typeof WATERMARK_PRESETS)[number] | 'custom' | 'logo'
const KINDS: { id: Kind; label: string }[] = [...WATERMARK_PRESETS.map((id) => ({ id, label: id })), { id: 'custom', label: 'Custom text' }, { id: 'logo', label: 'Logo image' }]
const COLOR_CHOICES = WATERMARK_COLORS.map((c) => ({ id: c.id, label: c.name }))

/** What to draw and where; `aspect` is the content's width ÷ height. */
type Watermark = { art: MarkArt; aspect: number; layout: WatermarkLayout }

/** Settings live above the file gate, so they survive choosing a different PDF. */
export default function WatermarkTool() {
  const [kind, setKind] = useState<Kind>('CONFIDENTIAL')
  const [custom, setCustom] = useState('')
  const [logo, setLogo] = useState<{ image: SignatureImage; fileName: string } | null>(null)
  const [logoError, setLogoError] = useState('')
  const [colorId, setColorId] = useState('grey')
  const [opacity, setOpacity] = useState(25)
  const [size, setSize] = useState(80)
  const [angle, setAngle] = useState(45)
  const [anchor, setAnchor] = useState(4) // index in ANCHORS: centre
  const font = useFont(interBoldUrl)

  function choose(k: Kind) {
    // Text is usually diagonal, logos upright; keep the user's angle while staying within one type.
    if ((k === 'logo') !== (kind === 'logo')) setAngle(k === 'logo' ? 0 : 45)
    setKind(k)
  }

  async function onUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // the same file can be chosen again
    if (!file) return
    setLogoError('')
    try {
      setLogo({ image: await readUpload(file), fileName: file.name })
    } catch (err) {
      setLogo(null)
      setLogoError(err instanceof Error ? err.message : String(err))
    }
  }

  const text = kind === 'logo' ? '' : kind === 'custom' ? cleanStampText(custom) : kind
  const missing = useMemo(() => (font instanceof Uint8Array && text ? missingChars(font, text) : []), [font, text])

  const content = useMemo((): { art: MarkArt; aspect: number } | null => {
    if (kind === 'logo') return logo && { art: { kind: 'image', bytes: logo.image.bytes, opacity: opacity / 100 }, aspect: logo.image.width / logo.image.height }
    if (!(font instanceof Uint8Array) || !text || missing.length) return null
    const art: MarkArt = { kind: 'text', font, lines: [text], color: WATERMARK_COLORS.find((c) => c.id === colorId)!.rgb, opacity: opacity / 100 }
    return { art, aspect: textWidthFor(art, 100) / 100 }
  }, [kind, logo, font, text, missing.length, colorId, opacity])

  const blocker =
    kind === 'logo'
      ? logo ? null : 'Choose a logo image first.'
      : font === 'error' ? "The watermark font couldn't be loaded. Reload the page and try again."
      : !font ? 'Loading the font…'
      : !text ? 'Type the watermark text first.'
      : missing.length ? 'Remove the characters the font can’t show.'
      : null

  const settings = (
    <>
      <Choice legend="Watermark" name="watermark-kind" choices={KINDS} value={kind} onChange={choose} />

      {kind === 'custom' && (
        <div>
          <label htmlFor="watermark-text" className="block font-semibold text-slate-900">
            Watermark text
          </label>
          <input
            id="watermark-text"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            maxLength={MAX_WATERMARK_TEXT}
            aria-invalid={missing.length > 0}
            aria-describedby={missing.length ? 'watermark-missing' : undefined}
            className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
          />
          {missing.length > 0 && (
            <p id="watermark-missing" role="alert" className="mt-1 text-sm text-red-700">
              The watermark font can't show: {missing.join(' ')}. Remove {missing.length === 1 ? 'it' : 'them'} to continue.
            </p>
          )}
        </div>
      )}

      {kind === 'logo' ? (
        <div className="flex flex-col items-start gap-2 text-sm">
          <label className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium hover:border-accent hover:text-accent has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="file" accept="image/png,image/jpeg" onChange={onUpload} className="sr-only" data-testid="logo-upload" />
            {logo ? 'Choose a different logo' : 'Choose a PNG or JPG'}
          </label>
          {logo && <p className="max-w-full truncate text-slate-700">{logo.fileName}</p>}
          {logoError && (
            <p role="alert" className="text-red-700">
              {logoError}
            </p>
          )}
          <p className="text-slate-600">Use a logo your office has approved. A PNG with a transparent background looks best; a JPG shows its background.</p>
        </div>
      ) : (
        <Choice legend="Colour" name="watermark-color" choices={COLOR_CHOICES} value={colorId} onChange={setColorId} />
      )}

      <Slider id="watermark-opacity" label="Opacity" unit="%" min={5} max={100} value={opacity} onChange={setOpacity} />
      <Slider id="watermark-size" label="Size" unit="%" min={10} max={100} value={size} onChange={setSize} />
      <Slider id="watermark-angle" label="Angle" unit="°" min={-90} max={90} value={angle} onChange={setAngle} />

      <fieldset>
        <legend className="mb-2 font-semibold text-slate-900">Position</legend>
        <div className="grid w-28 grid-cols-3 rounded-lg border border-slate-300 bg-white p-1">
          {ANCHORS.map((a, i) => (
            <label key={a.name} title={a.name} className="flex h-10 cursor-pointer items-center justify-center rounded hover:bg-slate-100">
              <input type="radio" name="watermark-position" aria-label={a.name} checked={anchor === i} onChange={() => setAnchor(i)} className="size-4 accent-accent" />
            </label>
          ))}
        </div>
      </fieldset>
    </>
  )

  const mark = content && { ...content, layout: { size, angle, anchor: ANCHORS[anchor] } }
  const settingsKey = [kind, text, logo?.fileName, logo?.image.bytes.length, colorId, opacity, size, angle, anchor].join('|')
  return (
    <SingleFileGate>
      {(source, change) => <Workspace source={source} change={change} settings={settings} settingsKey={settingsKey} mark={mark} blocker={blocker} />}
    </SingleFileGate>
  )
}

function Workspace(props: { source: PdfSource; change: ReactNode; settings: ReactNode; settingsKey: string; mark: Watermark | null; blocker: string | null }) {
  const { source, change, settings, settingsKey, mark } = props
  const [current, setCurrent] = useState(0)
  const [customStem, setCustomStem] = useState<string | null>(null)
  const geoms = useGeometries(source)
  const n = source.pageCount
  const viewerPages = useMemo(() => Array.from({ length: n }, (_, index) => ({ pdf: source.pdf, index, rotation: 0 })), [source.pdf, n])

  const target = usePageTarget(n)
  const { pages } = target
  const blocker = props.blocker ?? target.error ?? (geoms ? null : 'Checking page sizes…')
  const stem = customStem ?? baseName(outputName(source.name, 'watermarked'))
  const marked = pages.includes(current)

  async function run(): Promise<ExportResult> {
    const { art, aspect, layout } = mark!
    const data = await addMarks(
      source.bytes,
      pages.map((page) => ({ id: String(page), page, art, angle: layout.angle, rect: watermarkRect(geoms![page], aspect, layout) })),
    )
    const name = `${baseName(stem)}.pdf`
    return { name, data, type: 'application/pdf', message: `Added the watermark to ${pages.length} ${pages.length === 1 ? 'page' : 'pages'} in ${name}.` }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Preview" className="flex flex-col gap-2 lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        <div className="min-h-0 flex-1">
          <PdfViewer pages={viewerPages} current={current} onCurrentChange={setCurrent} overlay={mark && geoms && marked ? <MarkOverlay g={geoms[current]} art={mark.art} rect={watermarkRect(geoms[current], mark.aspect, mark.layout)} angle={mark.layout.angle} /> : null} />
        </div>
        <p className="min-h-5 text-sm text-slate-600" aria-live="polite">
          {!marked && pages.length > 0 && `Page ${current + 1} gets no watermark.`}
        </p>
      </section>

      <section aria-label="Watermark options" className="flex flex-col gap-5">
        <FileCard source={source} change={change} />

        {settings}

        <PageTarget id="watermark" label="Pages to watermark" state={target} />

        <ExportPanel
          key={`${settingsKey}|${target.key}`}
          summary="The watermark is drawn over the page. It shows how a document should be treated, but PDF editing software can remove it."
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomStem}
          suffix=".pdf"
          action="Add watermark and download"
          blocker={blocker}
          run={run}
        />
      </section>
    </div>
  )
}

function Slider(props: { id: string; label: string; unit: string; min: number; max: number; value: number; onChange: (n: number) => void }) {
  const text = `${props.value}${props.unit}`
  return (
    <div>
      <div className="flex justify-between">
        <label htmlFor={props.id} className="font-semibold text-slate-900">
          {props.label}
        </label>
        <span className="text-slate-600" aria-hidden="true">
          {text}
        </span>
      </div>
      <input id={props.id} type="range" min={props.min} max={props.max} step={5} value={props.value} aria-valuetext={text} onChange={(e) => props.onChange(Number(e.target.value))} className="mt-2 w-full accent-accent" />
    </div>
  )
}
