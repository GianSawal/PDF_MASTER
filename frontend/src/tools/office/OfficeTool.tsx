import { useState, type ReactNode } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { PlainFileGate } from '../../components/PlainFileGate'
import { ServiceGate } from '../../components/ServiceGate'
import type { ServiceInfo } from '../../lib/jobs'
import { MAX_FILE_MB } from '../../lib/loadPdf'
import { baseName } from '../../lib/names'
import { copyNote, useJob } from '../../lib/useJob'

/** Quick checks before anything is sent; the service checks the content. */
function problem(file: File) {
  if (/\.(doc|xls|ppt)$/i.test(file.name)) return 'This is an older Office format. Open it in Office and save it as .docx, .xlsx or .pptx, then add it again.'
  if (/\.(docm|xlsm|pptm)$/i.test(file.name)) return 'This file can contain macros. Save it in Office as .docx, .xlsx or .pptx, then add it again.'
  if (!/\.(docx|xlsx|pptx)$/i.test(file.name)) return "This file isn't a Word, Excel or PowerPoint file. Choose a file that ends in .docx, .xlsx or .pptx."
  if (file.size > MAX_FILE_MB * 1024 * 1024) return `This file is larger than the ${MAX_FILE_MB} MB limit.`
  return null
}

export default function OfficeTool() {
  return (
    <ServiceGate kind="office" task="Office to PDF">
      {(info) => <PlainFileGate kind="office" problem={problem}>{(file, card) => <Workspace file={file} card={card} info={info} />}</PlainFileGate>}
    </ServiceGate>
  )
}

function Workspace({ file, card, info }: { file: File; card: ReactNode; info: ServiceInfo }) {
  const original = file.name.replace(/\.\w+$/, '')
  const [stem, setStem] = useState(baseName(original))
  const { run: send } = useJob()

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const r = await send({ kind: 'office', doing: 'Converting' }, file, signal, progress)
    return { name: `${baseName(stem)}.pdf`, data: r.data, type: 'application/pdf', message: r.message }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      {card}
      <ul className="list-disc pl-5 text-sm text-slate-600">
        <li>LibreOffice does the converting, so spacing and page breaks can differ a little from Microsoft Office. Check the PDF before sending it.</li>
        <li>Excel sheets use their own print settings. A wide sheet is split over several pages unless it’s set to fit on one page.</li>
        <li>Tracked changes in Word are shown, including deleted text. Comments, hidden sheets and speaker notes are left out.</li>
        <li>Pictures linked from another file or website are left out.</li>
      </ul>
      <ExportPanel
        summary={copyNote(info.retention_hours)}
        nameLabel="Output file name"
        stem={stem}
        onStemChange={setStem}
        suffix=".pdf"
        action="Convert and download"
        blocker={null}
        run={run}
      />
    </div>
  )
}
