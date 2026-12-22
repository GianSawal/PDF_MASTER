import type { ReactNode } from 'react'
import type { PdfSource } from '../lib/loadPdf'
import { markNotes } from '../lib/marks'
import { formatBytes } from '../lib/names'

/** The open file, a way to change it, and what adding marks does to it. */
export function FileCard({ source, change }: { source: PdfSource; change: ReactNode }) {
  const notes = markNotes(source.features)
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="truncate font-medium text-slate-900">{source.name}</p>
      <p className="text-sm text-slate-500">
        {source.pageCount} {source.pageCount === 1 ? 'page' : 'pages'} · {formatBytes(source.size)}
      </p>
      <div className="mt-1">{change}</div>
      {notes.length > 0 && (
        <ul className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {notes.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
