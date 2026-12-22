import { useRef, useState, type ReactNode } from 'react'
import { download } from '../lib/download'

export type ExportResult = { name: string; data: Uint8Array | Blob; type: string; message: string }

type Run = (signal: AbortSignal, progress: (text: string) => void) => Promise<ExportResult>

type Props = {
  summary: ReactNode
  nameLabel: string
  stem: string
  onStemChange: (stem: string) => void
  /** Shown after the name field, e.g. ".pdf" or "_split.zip". */
  suffix: string
  action: string
  /** Why export is unavailable, or null when it can run. */
  blocker: string | null
  run: Run
  /** Another way to export the same thing. */
  second?: { action: string; run: Run }
}

type Status =
  | { kind: 'idle' }
  | { kind: 'working'; progress: string }
  | { kind: 'done'; result: ExportResult }
  | { kind: 'error'; message: string }

/**
 * Output name, export button, progress, cancel, success and error states.
 * Remount it (change its key) when the tool's inputs change, to clear a stale result.
 */
export function ExportPanel({ summary, nameLabel, stem, onStemChange, suffix, action, blocker, run, second }: Props) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const abort = useRef<AbortController | null>(null)

  async function start(run: Run) {
    const ac = new AbortController()
    abort.current = ac
    setStatus({ kind: 'working', progress: 'Working…' })
    try {
      const result = await run(ac.signal, (progress) => setStatus({ kind: 'working', progress }))
      if (ac.signal.aborted) return setStatus({ kind: 'idle' }) // cancelled just as it finished
      download(result.data, result.name, result.type)
      setStatus({ kind: 'done', result })
    } catch (e) {
      if (ac.signal.aborted) return setStatus({ kind: 'idle' })
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : 'Export failed. Try again.' })
    }
  }

  const working = status.kind === 'working'

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-sm text-slate-600">{summary}</div>
      <label htmlFor="output-name" className="mt-3 block text-sm font-medium text-slate-700">
        {nameLabel}
      </label>
      <div className="mt-1 flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-accent">
        <input
          id="output-name"
          value={stem}
          disabled={working}
          onChange={(e) => onStemChange(e.target.value)}
          className="min-w-0 flex-1 rounded-lg px-3 py-2 outline-none"
        />
        <span className="pr-3 text-sm text-slate-500">{suffix}</span>
      </div>

      {working ? (
        <div className="mt-4 flex items-center gap-3">
          <span className="size-5 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-accent" aria-hidden="true" />
          <span className="flex-1 text-sm text-slate-700">{status.progress}</span>
          <button type="button" onClick={() => abort.current?.abort()} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50">
            Cancel
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => start(run)}
            disabled={!!blocker}
            aria-describedby={blocker ? 'export-blocker' : undefined}
            className="mt-4 w-full rounded-lg bg-accent px-4 py-3 font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {action}
          </button>
          {second && (
            <button
              type="button"
              onClick={() => start(second.run)}
              disabled={!!blocker}
              aria-describedby={blocker ? 'export-blocker' : undefined}
              className="mt-2 w-full rounded-lg border border-accent px-4 py-3 font-medium text-accent hover:bg-accent-soft/50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-500"
            >
              {second.action}
            </button>
          )}
        </>
      )}
      {blocker && !working && (
        <p id="export-blocker" className="mt-2 text-sm text-slate-600">
          {blocker}
        </p>
      )}
      {status.kind === 'error' && (
        <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {status.message} Your files and settings are unchanged.
        </div>
      )}
      {status.kind === 'done' && (
        <div className="mt-3 rounded-lg border border-accent/30 bg-accent-soft/40 px-3 py-2 text-sm text-slate-800">
          <p className="break-words">{status.result.message}</p>
          <button
            type="button"
            onClick={() => download(status.result.data, status.result.name, status.result.type)}
            className="mt-1 font-medium text-accent underline"
          >
            Download again
          </button>
        </div>
      )}
      <p className="sr-only" role="status">
        {/* Announce start and result only; per-file progress would flood a screen reader. */}
        {status.kind === 'working' ? 'Working. This may take a moment.' : status.kind === 'done' ? `${status.result.message} Download started.` : ''}
      </p>
    </div>
  )
}
