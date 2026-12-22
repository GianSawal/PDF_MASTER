import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Choice } from '../../components/Choice'
import { ExportPanel, type ExportResult } from '../../components/ExportPanel'
import { FileCard } from '../../components/FileCard'
import { SingleFileGate } from '../../components/SingleFileGate'
import { runJob, type ServiceInfo } from '../../lib/jobs'
import type { PdfSource } from '../../lib/loadPdf'
import { baseName, formatBytes, outputName } from '../../lib/names'
import { useService } from '../../lib/useService'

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
  const { info, check } = useService()
  const [kind, setKind] = useState<Kind>('compress')
  if (info === 'checking') return <p role="status" className="text-slate-600">Looking for the local service…</p>
  if (!info?.worker) {
    return (
      <div role="alert" className="max-w-xl rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
        <p className="font-medium">{info ? 'Compressing isn’t ready yet.' : 'The local service isn’t running.'}</p>
        <p className="mt-1 text-sm">{info
            ? 'It may still be starting, or MySQL isn’t running on this computer. Wait a moment, then check again.'
            : 'Double-click “Start PDF Toolkit” in the toolkit’s folder and keep its window open, then check again.'}{' '}
          The other tools work without it.</p>
        <button type="button" onClick={check} className="mt-3 rounded-lg border border-amber-400 bg-white px-4 py-2 text-sm font-medium hover:bg-amber-100">
          Check again
        </button>
      </div>
    )
  }
  return <SingleFileGate>{(source, change) => <Workspace source={source} change={change} info={info} kind={kind} setKind={setKind} />}</SingleFileGate>
}

function Workspace({ source, change, info, kind, setKind }: { source: PdfSource; change: ReactNode; info: ServiceInfo; kind: Kind; setKind: (k: Kind) => void }) {
  const [customStem, setCustomStem] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  // Leaving the tool or changing the file stops the job, and with it the service's copy.
  const left = useRef(new AbortController())
  useEffect(() => {
    const ac = (left.current = new AbortController())
    return () => ac.abort()
  }, [])

  const stem = customStem ?? baseName(outputName(source.name, 'compressed'))
  async function run(signal: AbortSignal, progress: (text: string) => void): Promise<ExportResult> {
    setRunning(true)
    try {
      const file = new File([source.bytes as BlobPart], source.name, { type: 'application/pdf' })
      const r = await runJob(kind, file, AbortSignal.any([signal, left.current.signal]), progress)
      const saved = Math.round((1 - r.after / r.before) * 100)
      const sizes = `${formatBytes(r.before)} → ${formatBytes(r.after)}`
      const message = r.message || `${sizes} (${saved < 1 ? 'less than 1' : saved}% smaller).${kind === 'compress' && saved < 10 ? ' “Smaller file” may save more if it has pictures or scans.' : ''}`
      return { name: `${baseName(stem)}.pdf`, data: r.data, type: 'application/pdf', message }
    } finally {
      setRunning(false)
    }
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
        summary={`Your file is copied to the service on this computer, not to the internet. The copy is deleted when the result is ready, or after ${info.retention_hours} hours if something interrupts it.`}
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
