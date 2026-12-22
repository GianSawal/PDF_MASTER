import { useState, type ReactNode } from 'react'
import { formatBytes } from '../lib/names'
import { FilePicker } from './FilePicker'
import { SourceError } from './SourceError'

type Props = {
  kind: 'pdf' | 'office'
  /** Why this file can't be used, or null. */
  problem: (file: File) => string | null
  children: (file: File, card: ReactNode) => ReactNode
}

/** Like SingleFileGate, for files the browser can't open itself, such as Word files and locked PDFs. */
export function PlainFileGate({ kind, problem, children }: Props) {
  const [chosen, setChosen] = useState<{ file: File; key: string } | null>(null)
  if (!chosen) return <FilePicker kind={kind} multiple={false} onFiles={([file]) => setChosen({ file, key: crypto.randomUUID() })} />
  const { file, key } = chosen
  const clear = () => setChosen(null)
  const error = problem(file)
  if (error) return <SourceError name={file.name} message={error} onRemove={clear} />
  const card = (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="truncate font-medium text-slate-900">{file.name}</p>
      <p className="text-sm text-slate-500">{formatBytes(file.size)}</p>
      <button type="button" onClick={clear} className="mt-1 text-sm font-medium text-accent underline">
        Choose a different file
      </button>
    </div>
  )
  return <div key={key}>{children(file, card)}</div>
}
