import { useState, type ReactNode } from 'react'
import { Choice } from '../../components/Choice'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { ServiceGate } from '../../components/ServiceGate'
import { SingleFileGate } from '../../components/SingleFileGate'
import type { ServiceInfo } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, formatBytes, outputName } from '../../lib/names'
import { copyNote, useJob } from '../../lib/useJob'

const KINDS = [
  { id: 'compress' as const, label: 'Keep quality' },
  { id: 'shrink' as const, label: 'Smaller file' },
]
const NOTES = {
  compress: 'Nothing looks different. Often saves only a little, especially on scans.',
  shrink: 'Pictures and colour or grey scans are saved at lower quality (150 DPI JPEG), so fine detail can be lost. Text stays sharp unless it is part of a scan. Keep the original.',
}
type Kind = keyof typeof NOTES

export default function CompressTool() {
  const [kind, setKind] = useState<Kind>('compress')
  return (
    <ServiceGate kind={kind} task="Compressing">
      {(info) => <SingleFileGate>{(source, change) => <Workspace source={source} change={change} info={info} kind={kind} setKind={setKind} />}</SingleFileGate>}
    </ServiceGate>
  )
}

function Workspace({ source, change, info, kind, setKind }: { source: PdfSource; change: ReactNode; info: ServiceInfo; kind: Kind; setKind: (k: Kind) => void }) {
  const [customStem, setCustomStem] = useState<string | null>(null)
  const { running, run: send } = useJob()
  const stem = customStem ?? baseName(outputName(source.name, 'compressed'))
  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    const r = await send({ kind, doing: 'Compressing' }, source, signal, progress)
    const saved = Math.round((1 - r.after / r.before) * 100)
    const sizes = `${formatBytes(r.before)} → ${formatBytes(r.after)}`
    const message = r.message || `${sizes} (${saved < 1 ? 'less than 1' : saved}% smaller).${kind === 'compress' && saved < 10 ? ' “Smaller file” may save more if it has pictures or scans.' : ''}`
    return { name: `${baseName(stem)}.pdf`, data: r.data, type: 'application/pdf', message }
  }

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <FileCard
        source={source}
        change={change}
        notes={source.features.signed ? ['Digitally signed. Compressing changes the file, so that digital signature will no longer verify.'] : []}
      />
      <Choice legend="How to compress" name="kind" choices={KINDS} value={kind} onChange={setKind} disabled={running} note={NOTES[kind]} />
      <ExportPanel
        key={kind}
        summary={copyNote(info.retention_hours)}
        nameLabel="Output file name"
        stem={stem}
        onStemChange={setCustomStem}
        suffix=".pdf"
        action="Compress and download"
        blocker={null}
        run={run}
      />
    </div>
  )
}
