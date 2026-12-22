import { useEffect, useState, type ReactNode } from 'react'
import { Choice } from '../../components/Choice'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { PageThumb } from '../../components/PageThumb'
import { SingleFileGate } from '../../components/SingleFileGate'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, formatBytes } from '../../lib/names'
import { estimate, extension, imageName, imageSizeFor, pdfToImages, type ImageFormat, type Size } from '../../lib/pdfToImages'
import { formatRanges, planSplit } from '../../lib/ranges'

const FORMATS: { id: ImageFormat; label: string }[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpeg', label: 'JPG' },
]
const RESOLUTIONS = [
  { id: '96', label: '96 DPI · screen' },
  { id: '150', label: '150 DPI · standard' },
  { id: '300', label: '300 DPI · print' },
]

export default function PdfImagesTool() {
  return <SingleFileGate>{(source, change) => <Workspace source={source} change={change} />}</SingleFileGate>
}

function Workspace({ source, change }: { source: PdfSource; change: ReactNode }) {
  const count = source.pageCount
  const [input, setInput] = useState(count === 1 ? '1' : `1-${count}`)
  const [format, setFormat] = useState<ImageFormat>('png')
  const [dpi, setDpi] = useState('150')
  const [quality, setQuality] = useState(85)
  const [customStem, setCustomStem] = useState<string | null>(null)
  const [sizes, setSizes] = useState<Size[] | null>(null) // displayed page sizes in points
  const [sizeError, setSizeError] = useState(false)

  useEffect(() => {
    let live = true
    async function measure() {
      const out: Size[] = []
      for (let i = 1; live && i <= source.pageCount; i++) {
        const { width, height } = (await source.pdf.getPage(i)).getViewport({ scale: 1 })
        out.push({ width, height })
      }
      if (live) setSizes(out)
    }
    measure().catch(() => live && setSizeError(true))
    return () => {
      live = false
    }
  }, [source])

  const plan = planSplit('extract', input, count) // one list of pages, repeats dropped
  const pages = plan.ok ? plan.outputs[0].pages : []
  const included = new Set(pages)
  const options = { format, dpi: Number(dpi), quality }
  const many = pages.length > 1
  const stem = customStem ?? baseName(source.name)
  const showError = !plan.ok && input.trim() !== ''

  const est = sizes && pages.length ? estimate(pages.map((p) => sizes[p - 1]), options) : null
  const reduced = sizes ? pages.filter((p) => imageSizeFor(sizes[p - 1], options.dpi).reduced) : []
  const first = sizes && pages.length ? imageSizeFor(sizes[pages[0] - 1], options.dpi) : null
  const blocker = !plan.ok ? plan.error : sizeError ? "This PDF's pages couldn't be read. Choose the file again." : !sizes ? 'Checking page sizes…' : null

  function togglePage(page: number) {
    const next = new Set(included)
    if (!next.delete(page)) next.add(page)
    setInput(formatRanges([...next]))
  }

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const out = await pdfToImages(source.pdf, pages, baseName(stem), options, signal, progress)
    const size = formatBytes(out.data.size)
    return { ...out, message: many ? `Saved ${pages.length} images in ${out.name} (${size}).` : `Saved ${out.name} (${size}).` }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Image options" className="flex flex-col gap-5 lg:col-start-2 lg:row-start-1">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="truncate font-medium text-slate-900">{source.name}</p>
          <p className="text-sm text-slate-500">
            {count} {count === 1 ? 'page' : 'pages'} · {formatBytes(source.size)}
          </p>
          <div className="mt-1">{change}</div>
        </div>

        <div>
          <label htmlFor="image-pages" className="block font-semibold text-slate-900">
            Pages to save
          </label>
          <input
            id="image-pages"
            inputMode="numeric"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. 1-3, 5, 8-10"
            aria-invalid={showError}
            aria-describedby="image-pages-hint"
            className={`mt-2 w-full rounded-lg border bg-white px-3 py-2 ${showError ? 'border-red-400' : 'border-slate-300'}`}
          />
          <p id="image-pages-hint" className={`mt-1 text-sm ${showError ? 'text-red-700' : 'text-slate-600'}`} aria-live="polite">
            {showError ? plan.error : 'Type pages, or click them in the page list. Each page becomes one image.'}
          </p>
        </div>

        <Choice
          legend="Format"
          name="format"
          choices={FORMATS}
          value={format}
          onChange={setFormat}
          note={format === 'png' ? 'Sharpest for text and forms.' : 'Smaller files for scans and photos.'}
        />
        {format === 'jpeg' && (
          <div>
            <label htmlFor="jpeg-quality" className="flex justify-between font-semibold text-slate-900">
              JPG quality <span className="font-normal text-slate-600">{quality}</span>
            </label>
            <input id="jpeg-quality" type="range" min={40} max={100} step={5} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="mt-2 w-full accent-accent" />
          </div>
        )}
        <Choice legend="Resolution" name="resolution" choices={RESOLUTIONS} value={dpi} onChange={setDpi} />

        {reduced.length > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {reduced.length === 1 ? 'Page' : 'Pages'} {formatRanges(reduced)} {reduced.length === 1 ? 'is' : 'are'} too large for {dpi} DPI and will be saved at a lower resolution.
          </p>
        )}

        <ExportPanel
          key={`${input}|${format}|${dpi}|${quality}`}
          summary={
            <>
              <p>
                {pages.length} of {count} pages selected
                {first && ` · ${many ? 'first image ' : ''}${first.width} × ${first.height} px`}
              </p>
              {est && (
                <p className="mt-1">
                  Estimated download: {formatBytes(Math.round(est.low))} to {formatBytes(Math.round(est.high))}, scans at the high end. Uses about {formatBytes(est.memory)} of memory, one page at a time.
                </p>
              )}
              <p className="mt-1">Images are pictures of the pages: their text can't be selected and links don't work.</p>
            </>
          }
          nameLabel="Name prefix"
          stem={stem}
          onStemChange={setCustomStem}
          suffix={many ? '_images.zip' : pages.length ? imageName('', pages[0], count, format) : `.${extension(format)}`}
          action={many ? `Save ${pages.length} images (ZIP)` : 'Save image'}
          blocker={blocker}
          run={run}
        />
      </section>

      <section aria-labelledby="pages-heading" className="lg:col-start-1 lg:row-start-1">
        <h2 id="pages-heading" className="mb-3 font-semibold text-slate-900">
          Pages <span className="font-normal text-slate-600">· click to select</span>
        </h2>
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
          {Array.from({ length: count }, (_, i) => {
            const page = i + 1
            const on = included.has(page)
            return (
              <li key={page}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={`Page ${page}`}
                  onClick={() => togglePage(page)}
                  className={`flex w-full flex-col items-center gap-1 rounded-xl border p-2 hover:border-accent ${on ? 'border-accent bg-accent-soft/40' : 'border-slate-200 bg-white'}`}
                >
                  <PageThumb pdf={source.pdf} index={i} size={112} label="" />
                  <span className="text-sm text-slate-700">{page}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
