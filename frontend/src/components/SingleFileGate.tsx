import type { ReactNode } from 'react'
import type { PdfSource } from '../lib/loadPdf'
import { useSources } from '../lib/useSources'
import { FilePicker } from './FilePicker'
import { SourceError } from './SourceError'

type Props = { children: (source: PdfSource, changeFile: ReactNode) => ReactNode }

/** File picker → loading → error, then renders the workspace for one PDF. A new file resets the workspace. */
export function SingleFileGate({ children }: Props) {
  const { entries, add, retry, remove } = useSources()
  const entry = entries[0]

  if (!entry) return <FilePicker onFiles={(files) => add(files.slice(0, 1))} multiple={false} />
  if (entry.status === 'error') {
    return (
      <SourceError
        name={entry.file.name}
        message={entry.error}
        onRetry={entry.code === 'unknown' ? () => retry(entry.key) : undefined}
        onRemove={() => remove(entry.key)}
      />
    )
  }
  if (entry.status === 'loading') {
    return (
      <p role="status" className="flex items-center gap-3 text-slate-600">
        <span className="size-5 animate-spin rounded-full border-2 border-slate-300 border-t-accent" aria-hidden="true" />
        Opening {entry.file.name}…
      </p>
    )
  }
  const change = (
    <button type="button" onClick={() => remove(entry.key)} className="text-sm font-medium text-accent underline">
      Choose a different file
    </button>
  )
  return <div key={entry.key}>{children(entry.source, change)}</div>
}
