import { useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { PageTarget } from '../../components/PageTarget'
import { ServiceGate } from '../../components/ServiceGate'
import { SingleFileGate } from '../../components/SingleFileGate'
import type { ServiceInfo } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, outputName } from '../../lib/names'
import { formatRanges } from '../../lib/ranges'
import { copyNote, useJob } from '../../lib/useJob'
import { usePageTarget } from '../../lib/usePageTarget'

export default function OcrTool() {
  return (
    <ServiceGate kind="ocr" task="Text recognition">
      {(info) => <SingleFileGate>{(source, change) => <Workspace source={source} change={change} info={info} />}</SingleFileGate>}
    </ServiceGate>
  )
}

function Workspace({ source, change, info }: { source: PdfSource; change: ReactNode; info: ServiceInfo }) {
  const [customStem, setCustomStem] = useState<string | null>(null)
  const target = usePageTarget(source.pageCount)
  const { running, run: send } = useJob()
  const stem = customStem ?? baseName(outputName(source.name, 'searchable'))

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const pages = target.target === 'all' ? undefined : formatRanges(target.pages.map((p) => p + 1)).replaceAll(' ', '')
    const r = await send({ kind: 'ocr', pages, doing: 'Reading the pages' }, source, signal, progress)
    return { name: `${baseName(stem)}.pdf`, data: r.data, type: 'application/pdf', message: r.message }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <FileCard
        source={source}
        change={change}
        notes={source.features.signed ? ['Digitally signed. Adding text changes the file, so that digital signature will no longer verify.'] : []}
      />
      <fieldset disabled={running} className="disabled:opacity-60">
        <PageTarget id="ocr" label="Pages to read" state={target} verb="Reads" />
      </fieldset>
      <div className="text-sm text-slate-600">
        <p>Adds invisible text over scanned pages, so you can search, select and copy it. The pages look the same.</p>
        <ul className="mt-2 list-disc pl-5">
          <li>Reads printed English and Filipino. Handwriting usually can’t be read.</li>
          <li>Recognized text can contain mistakes, and “₱” is often read as “P”. Check names, amounts and dates against the page.</li>
          <li>Pages that already have text are left as they are. Turn sideways or upside-down pages upright first, with Organize pages.</li>
        </ul>
      </div>
      <ExportPanel
        key={target.key}
        summary={`${copyNote(info.retention_hours)} Long files can take several minutes.`}
        nameLabel="Output file name"
        stem={stem}
        onStemChange={setCustomStem}
        suffix=".pdf"
        action="Recognize text and download"
        blocker={target.error ? 'Choose the pages to read first.' : null}
        run={run}
      />
    </div>
  )
}
