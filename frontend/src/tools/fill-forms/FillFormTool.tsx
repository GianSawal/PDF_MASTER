import interUrl from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?url'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { PdfViewer } from '../../components/PdfViewer'
import { SingleFileGate } from '../../components/SingleFileGate'
import { checkField, fillForm, formNotes, readFields, type FieldProblem, type FieldValue, type FormField } from '../../lib/forms'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { useFont } from '../../lib/useFont'
import { useGeometries } from '../../lib/useGeometries'
import { ListField, PageField } from './FormControls'

/** Answers live inside the file's workspace: a different file, or leaving the tool, clears them. */
export default function FillFormTool() {
  return <SingleFileGate>{(source, change) => <FormGate source={source} change={change} />}</SingleFileGate>
}

function FormGate({ source, change }: { source: PdfSource; change: ReactNode }) {
  const [fields, setFields] = useState<FormField[] | 'error' | null>(null)
  useEffect(() => {
    let live = true
    readFields(source.pdf).then(
      (f) => live && setFields(f),
      () => live && setFields('error'),
    )
    return () => {
      live = false
    }
  }, [source.pdf])

  if (!fields) return <p role="status" className="text-slate-600">Looking for form fields…</p>
  const { blocked, notes } = fields === 'error' ? { blocked: "This PDF's form fields couldn't be read.", notes: [] } : formNotes(source.features, fields)
  if (fields === 'error' || blocked) {
    return (
      <div className="flex max-w-xl flex-col gap-4">
        <FileCard source={source} change={change} notes={[]} />
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
          {blocked}
        </p>
      </div>
    )
  }
  return <Workspace source={source} fields={fields} card={<FileCard source={source} change={change} notes={notes} />} />
}

const same = (a: FieldValue, b: FieldValue) => JSON.stringify(a) === JSON.stringify(b)

function Workspace({ source, fields, card }: { source: PdfSource; fields: FormField[]; card: ReactNode }) {
  const [current, setCurrent] = useState(fields.find((f) => !f.readOnly && f.kind !== 'unsupported')?.widgets[0].page ?? 0)
  const [active, setActive] = useState<string | null>(null)
  const [changes, setChanges] = useState<Record<string, FieldValue>>({})
  const [customStem, setCustomStem] = useState<string | null>(null)
  const font = useFont(interUrl)
  const geoms = useGeometries(source)
  const n = source.pageCount
  const viewerPages = useMemo(() => Array.from({ length: n }, (_, index) => ({ pdf: source.pdf, index, rotation: 0 })), [source.pdf, n])

  const valueOf = (f: FormField) => (Object.hasOwn(changes, f.name) ? changes[f.name] : f.value)
  // Only changed fields are written, so only those can block.
  const change = (f: FormField, value: FieldValue) =>
    setChanges((c) => {
      const { [f.name]: _, ...rest } = c
      return same(value, f.value) ? rest : { ...rest, [f.name]: value }
    })

  const usable = fields.map((field, i) => ({ field, id: `field-${i}` })).filter(({ field }) => field.kind !== 'unsupported')
  const problems = new Map<string, FieldProblem>()
  if (font instanceof Uint8Array) {
    for (const { field } of usable) {
      const p = checkField(field, valueOf(field), font)
      if (p && (!p.blocking || Object.hasOwn(changes, field.name))) problems.set(field.name, p)
    }
  }
  const wrong = usable.filter(({ field }) => problems.get(field.name)?.blocking)
  const empty = usable.filter(({ field }) => problems.get(field.name)?.blocking === false)

  const blocker =
    font === 'error' ? "The font couldn't be loaded. Reload the page and try again."
    : !font ? 'Loading the font…'
    : wrong.length ? `Correct ${wrong.length === 1 ? 'the field' : `the ${wrong.length} fields`} listed above first.`
    : null

  const stem = customStem ?? baseName(outputName(source.name, 'filled'))
  const save = async (flatten: boolean): Promise<ExportResult> => {
    const data = await fillForm(source.bytes, changes, { font: font as Uint8Array, flatten })
    const name = `${baseName(stem)}${flatten ? '-flattened' : ''}.pdf`
    return { name, data, type: 'application/pdf', message: `Saved ${flatten ? 'a flattened copy' : 'an editable form'} as ${name}.` }
  }

  const focusField = (f: FormField) => {
    setActive(f.name)
    if (!f.widgets.some((w) => w.page === current)) setCurrent(f.widgets[0].page)
  }
  const jumpList = (items: typeof usable) => (
    <ul className="mt-1 max-h-40 overflow-y-auto">
      {items.map(({ field, id }) => (
        <li key={id}>
          <button type="button" onClick={() => document.getElementById(id)?.querySelector<HTMLElement>('input,select,textarea')?.focus()} className="py-0.5 text-left break-words underline">
            {field.label}
          </button>
          {problems.get(field.name)?.blocking && `: ${problems.get(field.name)!.message}`}
        </li>
      ))}
    </ul>
  )
  const pagesWithFields = [...new Set(usable.map(({ field }) => field.widgets[0].page))]

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section aria-label="Form pages" className="flex flex-col gap-2 lg:sticky lg:top-6 lg:h-[calc(100dvh-8rem)]">
        <a href="#field-list" className="sr-only focus:not-sr-only focus:rounded focus:bg-white focus:px-3 focus:py-2">
          Skip to the list of fields
        </a>
        <div className="min-h-0 flex-1">
          <PdfViewer
            pages={viewerPages}
            current={current}
            onCurrentChange={setCurrent}
            overlay={
              geoms && (
                <div className="@container absolute inset-0">
                  {usable.flatMap(({ field }) =>
                    field.readOnly
                      ? []
                      : field.widgets.map((w, i) =>
                          w.page !== current ? null : (
                            <PageField
                              key={`${field.name}-${i}`}
                              field={field}
                              widget={w}
                              g={geoms[current]}
                              value={valueOf(field)}
                              onChange={(v) => change(field, v)}
                              active={active === field.name}
                              invalid={!!problems.get(field.name)?.blocking}
                              onFocus={() => setActive(field.name)}
                            />
                          ),
                        ),
                  )}
                </div>
              )
            }
          />
        </div>
        <p className="text-sm text-slate-600">Type in the blue boxes, or use the list of fields.</p>
      </section>

      <section aria-label="Form options" className="flex min-w-0 flex-col gap-5">
        {card}
        <section id="field-list" tabIndex={-1} aria-label="List of fields" className="rounded-xl border border-slate-200 bg-white p-4 lg:max-h-[60vh] lg:overflow-y-auto">
          {pagesWithFields.map((page) => (
            <div key={page} className="mb-5 last:mb-0">
              <h2 className="mb-2 font-semibold text-slate-900">Page {page + 1}</h2>
              <div className="flex flex-col gap-4">
                {usable.map(({ field, id }) =>
                  field.widgets[0].page !== page ? null : (
                    <ListField key={id} id={id} field={field} value={valueOf(field)} onChange={(v) => change(field, v)} problem={problems.get(field.name) ?? null} onFocus={() => focusField(field)} />
                  ),
                )}
              </div>
            </div>
          ))}
        </section>

        {wrong.length > 0 && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <p className="font-medium">Correct before downloading:</p>
            {jumpList(wrong)}
          </div>
        )}
        {empty.length > 0 && (
          <div role="group" aria-label="Required fields still empty" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p className="font-medium">Required and still empty ({empty.length}). You can download anyway.</p>
            {jumpList(empty)}
          </div>
        )}

        <ExportPanel
          key={JSON.stringify(changes)}
          summary={
            <ul className="flex flex-col gap-1">
              <li>
                <strong className="font-medium text-slate-900">Editable form:</strong> the answers can still be changed later.
              </li>
              <li>
                <strong className="font-medium text-slate-900">Flattened copy:</strong> the answers become part of the page and are no longer form fields.
              </li>
            </ul>
          }
          nameLabel="Output file name"
          stem={stem}
          onStemChange={setCustomStem}
          suffix=".pdf"
          action="Download editable form"
          blocker={blocker}
          run={() => save(false)}
          second={{ action: 'Download flattened copy', run: () => save(true) }}
        />
      </section>
    </div>
  )
}
