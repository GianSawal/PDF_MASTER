/** Word-level text comparison of two PDFs, page by page (page 1 with page 1, and so on). */
import { diffArrays } from 'diff'
import type { PDFDocumentProxy } from 'pdfjs-dist'

export type Word = {
  text: string
  /** Last word on its line: only used to show the text in its original lines. */
  eol: boolean
  /** Hyphenated across two lines ("infor-" + "mation"): the same as the word without that hyphen. */
  broken: boolean
}

/** `change`: at least one of the two texts is not empty. */
export type Segment = { kind: 'same'; text: string } | { kind: 'change'; removed: string; added: string }

export type PageResult = {
  /** 0-based */
  page: number
  /** The file that has this page; 'both' when it could be compared. */
  side: 'both' | 'original' | 'revised'
  segments: Segment[]
  changes: number
  /** Words */
  added: number
  removed: number
  /** Files whose page has no text: blank, or a scan. */
  noText: ('original' | 'revised')[]
}

type Item = { str: string; hasEOL: boolean; /** [a, b, c, d, x, y] */ transform?: number[]; width?: number }

/** pdf.js adds no space between texts drawn separately (such as flattened form answers), so check where they are. */
function apart(a: Item, b: Item) {
  if (!a.transform || !b.transform || !a.str || !b.str) return false
  const [p, q, , , x, y] = a.transform
  const size = Math.hypot(p, q) || 1
  const [endX, endY] = [x + ((a.width ?? 0) * p) / size, y + ((a.width ?? 0) * q) / size]
  return Math.hypot(b.transform[4] - endX, b.transform[5] - endY) > size * 0.5 // more than a superscript's shift
}

/** Splits a page's text into words. Line breaks don't matter for the comparison, so reflowed text stays equal. */
export function wordsOf(items: Item[]): Word[] {
  const text = items
    .map((item, i) => (i && apart(items[i - 1], item) ? ' ' : '') + item.str + (item.hasEOL ? '\n' : ''))
    .join('')
    .replace(/[\uFB00-\uFB06]/g, (c) => c.normalize('NFKC')) // ligatures, e.g. "ﬁ"
    .normalize('NFC')
    .replace(/\u00AD/g, '') // soft hyphens
  const words: Word[] = []
  let join = false
  for (const line of text.split('\n')) {
    const parts = line.split(/\s+/).filter(Boolean)
    if (!parts.length) continue
    if (join && /^\p{Ll}/u.test(parts[0])) {
      const last = words[words.length - 1]
      last.text += parts.shift()
      last.broken = true
      if (parts.length) last.eol = false
    }
    for (const p of parts) words.push({ text: p, eol: false, broken: false })
    words[words.length - 1].eol = true
    join = /\p{L}[-\u2010]$/u.test(words[words.length - 1].text)
  }
  return words
}

const bare = (s: string) => s.replace(/[-\u2010]/g, '')
const equal = (a: Word, b: Word) => a.text === b.text || ((a.broken || b.broken) && bare(a.text) === bare(b.text))

/** Words as shown, in their original lines. */
const show = (words: Word[]) => words.map((w, i) => (i === words.length - 1 ? w.text : w.text + (w.eol ? '\n' : ' '))).join('')

export function compareWords(a: Word[], b: Word[]): { segments: Segment[]; changes: number; added: number; removed: number } {
  // After 2 s (very long pages with little in common) the whole page counts as replaced.
  const parts = diffArrays(a, b, { comparator: equal, timeout: 2000 }) ?? [
    { removed: true, added: false, count: a.length },
    { removed: false, added: true, count: b.length },
  ]
  const segments: Segment[] = []
  let [ia, ib, added, removed] = [0, 0, 0, 0]
  for (const p of parts) {
    if (!p.count) continue
    if (!p.added && !p.removed) {
      segments.push({ kind: 'same', text: show(b.slice(ib, ib + p.count)) })
      ;[ia, ib] = [ia + p.count, ib + p.count]
      continue
    }
    // A removal next to an addition is one change.
    let change = segments[segments.length - 1]
    if (change?.kind !== 'change') segments.push((change = { kind: 'change', removed: '', added: '' }))
    if (p.removed) {
      change.removed = show(a.slice(ia, (ia += p.count)))
      removed += p.count
    } else {
      change.added = show(b.slice(ib, (ib += p.count)))
      added += p.count
    }
  }
  return { segments, changes: segments.filter((s) => s.kind === 'change').length, added, removed }
}

export function comparePage(page: number, a: Word[] | null, b: Word[] | null): PageResult {
  const noText = [...(a && !a.length ? (['original'] as const) : []), ...(b && !b.length ? (['revised'] as const) : [])]
  if (a && b) return { page, side: 'both', noText, ...compareWords(a, b) }
  const only = (a ?? b)!
  return { page, side: a ? 'original' : 'revised', noText, segments: only.length ? [{ kind: 'same', text: show(only) }] : [], changes: 0, added: 0, removed: 0 }
}

/** Null when aborted. */
export async function comparePdfs(original: PDFDocumentProxy, revised: PDFDocumentProxy, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<PageResult[] | null> {
  const total = Math.max(original.numPages, revised.numPages)
  const words = async (pdf: PDFDocumentProxy, i: number) => {
    if (i >= pdf.numPages) return null
    const { items } = await (await pdf.getPage(i + 1)).getTextContent()
    return wordsOf(items.filter((t) => 'str' in t))
  }
  const results: PageResult[] = []
  for (let i = 0; i < total; i++) {
    const [a, b] = await Promise.all([words(original, i), words(revised, i)])
    if (signal.aborted) return null
    results.push(comparePage(i, a, b))
    progress(i + 1, total)
  }
  return results
}
