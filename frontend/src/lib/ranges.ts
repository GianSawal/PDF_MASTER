/** Page ranges use 1-based page numbers, e.g. "1-3, 5, 8-10". */
export type Range = { start: number; end: number }

type Result<T> = ({ ok: true } & T) | { ok: false; error: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function parseRanges(input: string, pageCount: number): Result<{ ranges: Range[] }> {
  const tokens = input
    .replace(/[–—]/g, '-') // en/em dashes from copy-paste
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  if (!tokens.length) return { ok: false, error: 'Enter at least one page or range, like 1-3, 5.' }

  const ranges: Range[] = []
  for (const token of tokens) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token)
    if (!m) return { ok: false, error: `“${token}” isn't a page or range. Use numbers like 5 or 1-3, separated by commas.` }
    const start = Number(m[1])
    const end = m[2] === undefined ? start : Number(m[2])
    if (start === 0 || end === 0) return { ok: false, error: 'Page numbers start at 1.' }
    if (start > end) return { ok: false, error: `“${token}” is reversed. Did you mean ${end}-${start}?` }
    if (end > pageCount) {
      return { ok: false, error: `Page ${end} doesn't exist. This PDF has ${plural(pageCount, 'page')}.` }
    }
    ranges.push({ start, end })
  }
  return { ok: true, ranges }
}

export const expand = (r: Range) => Array.from({ length: r.end - r.start + 1 }, (_, i) => r.start + i)

/** [1,2,3,5,8,9] → "1-3, 5, 8-9". Sorts and removes duplicates. */
export function formatRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`)
  }
  return parts.join(', ')
}

const rangeLabel = (r: Range) => (r.start === r.end ? `page-${r.start}` : `pages-${r.start}-${r.end}`)

export type SplitMode = 'ranges' | 'every' | 'extract'
export type SplitOutput = { label: string; pages: number[] }
export type SplitPlan = Result<{ outputs: SplitOutput[]; notes: string[] }>

/**
 * - ranges:  one file per range. Overlaps are allowed; the page goes into each file.
 * - every:   one file per N pages; the last file may be shorter.
 * - extract: one combined file, pages in the order written; a page listed twice is included once.
 */
export function planSplit(mode: SplitMode, input: string, pageCount: number): SplitPlan {
  if (mode === 'every') {
    const n = Number(input)
    if (!/^\d+$/.test(input.trim()) || n < 1) return { ok: false, error: 'Enter a whole number of pages, 1 or more.' }
    const outputs: SplitOutput[] = []
    for (let start = 1; start <= pageCount; start += n) {
      const r = { start, end: Math.min(start + n - 1, pageCount) }
      outputs.push({ label: rangeLabel(r), pages: expand(r) })
    }
    const notes = n >= pageCount ? [`This PDF has ${plural(pageCount, 'page')}, so this makes a single file.`] : []
    return { ok: true, outputs, notes }
  }

  const parsed = parseRanges(input, pageCount)
  if (!parsed.ok) return parsed
  const all = parsed.ranges.flatMap(expand)
  const repeated = formatRanges(all.filter((p, i) => all.indexOf(p) !== i))

  if (mode === 'ranges') {
    const notes = repeated ? [`Page ${repeated} is in more than one range, so it appears in more than one file.`] : []
    return { ok: true, outputs: parsed.ranges.map((r) => ({ label: rangeLabel(r), pages: expand(r) })), notes }
  }

  const pages = [...new Set(all)]
  const compact = formatRanges(pages).replace(/, /g, '_')
  const label = compact.length <= 40 && !compact.includes('_') && !compact.includes('-') ? `page-${compact}` : compact.length <= 40 ? `pages-${compact}` : `${pages.length}-pages`
  const notes = repeated ? [`Page ${repeated} is listed more than once. It's included once.`] : []
  return { ok: true, outputs: [{ label, pages }], notes }
}

/** Keeps order; compresses ascending runs: [1,3,2,2,4,5,6] → "1, 3, 2, 2, 4-6". */
export function formatSequence(pages: number[]): string {
  const parts: string[] = []
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]
    while (pages[i + 1] === pages[i] + 1) i++
    parts.push(start === pages[i] ? `${start}` : `${start}-${pages[i]}`)
  }
  return parts.join(', ')
}
