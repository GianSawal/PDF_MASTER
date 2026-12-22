import { useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { PageThumb } from '../../components/PageThumb'
import { SingleFileGate } from '../../components/SingleFileGate'
import { zip } from '../../lib/download'
import { buildPdf } from '../../lib/exportPdf'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, formatBytes } from '../../lib/names'
import { newId } from '../../lib/pages'
import { formatRanges, planSplit, type SplitMode } from '../../lib/ranges'

const MODES: { id: SplitMode; title: string; detail: string }[] = [
  { id: 'ranges', title: 'Split by ranges', detail: 'Each range becomes its own PDF.' },
  { id: 'every', title: 'Split every N pages', detail: 'Makes a new PDF every N pages.' },
  { id: 'extract', title: 'Extract pages', detail: 'The pages you choose are combined into one PDF.' },
]

export default function SplitTool() {
  return <SingleFileGate>{(source, change) => <SplitWorkspace source={source} change={change} />}</SingleFileGate>
}

function SplitWorkspace({ source, change }: { source: PdfSource; change: ReactNode }) {
  const [mode, setMode] = useState<SplitMode>('ranges')
  const [inputs, setInputs] = useState<Record<SplitMode, string>>({ ranges: '', every: '1', extract: '' })
  const [customStem, setCustomStem] = useState<string | null>(null)

  const count = source.pageCount
  const input = inputs[mode]
  const plan = planSplit(mode, input, count)
  const included = new Set(plan.ok ? plan.outputs.flatMap((o) => o.pages) : [])
  const stem = customStem ?? baseName(source.name)
  const many = plan.ok && plan.outputs.length > 1
  const setInput = (value: string) => setInputs((cur) => ({ ...cur, [mode]: value }))

  function togglePage(page: number) {
    const next = new Set(included)
    if (next.has(page)) next.delete(page)
    else next.add(page)
    setInput(formatRanges([...next]))
  }

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    if (!plan.ok) throw new Error(plan.error)
    const base = baseName(stem)
    const sources = new Map([[source.id, source.bytes]])
    const parsed = new Map() // parse the source once for all outputs
    const files: { name: string; data: Uint8Array }[] = []
    for (const [i, out] of plan.outputs.entries()) {
      if (signal.aborted) throw new Error('Cancelled')
      progress(`Creating file ${i + 1} of ${plan.outputs.length}…`)
      const pages = out.pages.map((p) => ({ id: newId(), sourceId: source.id, index: p - 1, rotation: 0 as const }))
      files.push({ name: `${base}_${out.label}.pdf`, data: await buildPdf(pages, sources, parsed) })
      await new Promise((r) => setTimeout(r)) // let progress paint and Cancel respond
    }
    if (files.length === 1) {
      const pages = plan.outputs[0].pages.length
      return { ...files[0], type: 'application/pdf', message: `Created ${files[0].name} with ${pages} ${pages === 1 ? 'page' : 'pages'}.` }
    }
    progress('Packing the ZIP file…')
    const name = `${base}_split.zip`
    return { name, data: zip(files), type: 'application/zip', message: `Created ${files.length} PDFs in ${name}.` }
  }

  const inputId = 'split-input'
  const showError = !plan.ok && input.trim() !== ''

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Split options" className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="truncate font-medium text-slate-900">{source.name}</p>
          <p className="text-sm text-slate-500">
            {count} {count === 1 ? 'page' : 'pages'} · {formatBytes(source.size)}
          </p>
          <div className="mt-1">{change}</div>
          {source.notes.length > 0 && (
            <ul className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {source.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-semibold text-slate-900">How to split</legend>
          {MODES.map((m) => (
            <label
              key={m.id}
              className={`flex cursor-pointer gap-3 rounded-xl border bg-white p-3 ${mode === m.id ? 'border-accent ring-1 ring-accent' : 'border-slate-200 hover:border-slate-300'}`}
            >
              <input type="radio" name="split-mode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} className="mt-1 accent-accent" />
              <span>
                <span className="block font-medium text-slate-900">{m.title}</span>
                <span className="block text-sm text-slate-600">{m.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div>
          <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
            {mode === 'every' ? 'Pages per file' : mode === 'ranges' ? 'Page ranges' : 'Pages to extract'}
          </label>
          <input
            id={inputId}
            type={mode === 'every' ? 'number' : 'text'}
            inputMode="numeric"
            min={mode === 'every' ? 1 : undefined}
            max={mode === 'every' ? count : undefined}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={mode === 'every' ? '' : 'e.g. 1-3, 5, 8-10'}
            aria-invalid={showError}
            aria-describedby={`${inputId}-hint`}
            className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 ${showError ? 'border-red-400' : 'border-slate-300'}`}
          />
          <p id={`${inputId}-hint`} className={`mt-1 text-sm ${showError ? 'text-red-700' : 'text-slate-600'}`} aria-live="polite">
            {showError
              ? plan.error
              : mode === 'every'
                ? `From 1 to ${count}.`
                : mode === 'ranges'
                  ? `Pages 1 to ${count}, separated by commas. Ranges may overlap.`
                  : 'Type pages, or click them in the page list. Pages keep the order you type.'}
          </p>
        </div>

        {plan.ok && (
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <p className="font-medium text-slate-900">
              {many ? `This makes ${plan.outputs.length} separate PDFs, downloaded together as a ZIP:` : 'This makes one PDF:'}
            </p>
            <ul className="mt-2 flex max-h-48 flex-col gap-1 overflow-auto text-slate-600">
              {plan.outputs.slice(0, 50).map((o, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="truncate">{`${baseName(stem)}_${o.label}.pdf`}</span>
                  <span className="shrink-0 text-slate-500">
                    {o.pages.length} {o.pages.length === 1 ? 'page' : 'pages'}
                  </span>
                </li>
              ))}
              {plan.outputs.length > 50 && <li>…and {plan.outputs.length - 50} more</li>}
            </ul>
            {plan.notes.map((n) => (
              <p key={n} className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-sky-900">
                {n}
              </p>
            ))}
          </div>
        )}

        <ExportPanel
          key={`${mode}|${input}`}
          summary={plan.ok ? `${included.size} of ${count} pages selected` : 'No pages selected yet'}
          nameLabel="Name prefix"
          stem={stem}
          onStemChange={setCustomStem}
          suffix={plan.ok ? (many ? '_split.zip' : `_${plan.outputs[0].label}.pdf`) : '.pdf'}
          action={!plan.ok ? 'Split and download' : many ? `Split into ${plan.outputs.length} files (ZIP)` : mode === 'extract' ? 'Extract and download' : 'Split and download'}
          blocker={plan.ok ? null : plan.error}
          run={run}
        />
      </section>

      <section aria-labelledby="pages-heading" className="lg:col-start-1 lg:row-start-1">
        <h2 id="pages-heading" className="mb-3 font-semibold text-slate-900">
          Pages {mode === 'extract' && <span className="font-normal text-slate-600">· click to select</span>}
        </h2>
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
          {Array.from({ length: count }, (_, i) => {
            const page = i + 1
            const on = included.has(page)
            const thumb = <PageThumb pdf={source.pdf} index={i} size={112} label={`Page ${page}`} />
            const cls = `flex w-full flex-col items-center gap-1 rounded-xl border p-2 ${on ? 'border-accent bg-accent-soft/40' : 'border-slate-200 bg-white'}`
            return (
              <li key={page}>
                {mode === 'extract' ? (
                  <button type="button" aria-pressed={on} aria-label={`Page ${page}`} onClick={() => togglePage(page)} className={`${cls} hover:border-accent`}>
                    {thumb}
                    <span className="text-sm text-slate-700">{page}</span>
                  </button>
                ) : (
                  <div className={cls}>
                    {thumb}
                    <span className="text-sm text-slate-700">
                      {page}
                      {on && <span className="sr-only"> (included)</span>}
                    </span>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
