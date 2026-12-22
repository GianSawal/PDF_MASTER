import { formatRanges } from '../lib/ranges'
import type { usePageTarget } from '../lib/usePageTarget'
import { Choice } from './Choice'

/** `id` prefixes the field names; `label` names the text field, e.g. "Pages to watermark". */
export function PageTarget({ id, label, state, verb = 'Marks' }: { id: string; label: string; verb?: string; state: ReturnType<typeof usePageTarget> }) {
  const { count, target, setTarget, text, setText, pages, error } = state
  const showError = !!error && !!text.trim()
  return (
    <div>
      <Choice
        legend="Pages"
        name={`${id}-target`}
        choices={[
          { id: 'all' as const, label: `All pages (${count})` },
          { id: 'ranges' as const, label: 'Some pages' },
        ]}
        value={target}
        onChange={setTarget}
      />
      {target === 'ranges' && (
        <>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. 1-3, 5"
            aria-label={label}
            aria-invalid={showError}
            aria-describedby={`${id}-pages-hint`}
            className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
          />
          <p id={`${id}-pages-hint`} aria-live="polite" className={`mt-1 text-sm ${showError ? 'text-red-700' : 'text-slate-600'}`}>
            {error ? (showError ? error : `Page numbers 1 to ${count}, like 1-3, 5.`) : `${verb} pages ${formatRanges(pages.map((p) => p + 1))}.`}
          </p>
        </>
      )}
    </div>
  )
}
