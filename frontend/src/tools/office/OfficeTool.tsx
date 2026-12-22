import { useState } from 'react'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FilePicker } from '../../components/FilePicker'
import { ServiceGate } from '../../components/ServiceGate'
import { SourceError } from '../../components/SourceError'
import type { ServiceInfo } from '../../lib/jobs'
import { MAX_FILE_MB } from '../../lib/loadPdf'
import { baseName, formatBytes } from '../../lib/names'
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
      {(info) => <Files info={info} />}
    </ServiceGate>
  )
}

function Files({ info }: { info: ServiceInfo }) {
  const [file, setFile] = useState<File | null>(null)
  const clear = () => setFile(null)
  if (!file) return <FilePicker kind="office" multiple={false} onFiles={(files) => setFile(files[0])} />
  const error = problem(file)
  return error ? <SourceError name={file.name} message={error} onRemove={clear} /> : <Workspace file={file} onClear={clear} info={info} />
}

function Workspace({ file, onClear, info }: { file: File; onClear: () => void; info: ServiceInfo }) {
  const original = file.name.replace(/\.\w+$/, '')
  const [stem, setStem] = useState(baseName(original))
  const { run: send } = useJob()

  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const r = await send({ kind: 'office', doing: 'Converting' }, file, signal, progress)
    return { name: `${baseName(stem)}.pdf`, data: r.data, type: 'application/pdf', message: r.message }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="truncate font-medium text-slate-900">{file.name}</p>
        <p className="text-sm text-slate-500">{formatBytes(file.size)}</p>
        <button type="button" onClick={onClear} className="mt-1 text-sm font-medium text-accent underline">
          Choose a different file
        </button>
      </div>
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
