import type { ReactNode } from 'react'
import type { ServiceInfo } from '../lib/jobs'
import { useService } from '../lib/useService'

const PROGRAMS: Record<string, string> = { ocr: 'Tesseract', office: 'LibreOffice' }

/** Shows the tool when the local service can run it, or else says what to do. `task`: e.g. "Compressing". `queued`: needs the worker and MySQL. */
export function ServiceGate({ kind, task, queued = true, children }: { kind: string; task: string; queued?: boolean; children: (info: ServiceInfo) => ReactNode }) {
  const { info, check } = useService()
  if (info === 'checking') return <p role="status" className="text-slate-600">Looking for the local service…</p>
  if (info && (info.worker || !queued) && info.kinds.includes(kind)) return children(info)
  const [title, help] = !info
    ? ['The local service isn’t running.', 'Double-click “Start PDF Toolkit” in the toolkit’s folder and keep its window open, then check again.']
    : !info.kinds.includes(kind)
      ? [`${task} isn’t set up on this computer.`, PROGRAMS[kind] ? `It needs a free program called ${PROGRAMS[kind]}. The toolkit’s setup notes say how to install it. Then restart the toolkit.` : 'The toolkit was updated while it was open. Close its window and start it again.']
      : [`${task} isn’t ready yet.`, 'It may still be starting, or MySQL isn’t running on this computer. Wait a moment, then check again.']
  return (
    <div role="alert" className="max-w-xl rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm">{help} The other tools work without it.</p>
      <button type="button" onClick={check} className="mt-3 rounded-lg border border-amber-400 bg-white px-4 py-2 text-sm font-medium hover:bg-amber-100">
        Check again
      </button>
    </div>
  )
}
