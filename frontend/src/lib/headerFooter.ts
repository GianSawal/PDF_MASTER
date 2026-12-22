/** Page numbers, headers and footers: text for each page and where it goes. Pure (no DOM). */
import { fromView, viewSize, type MarkRect, type PageGeometry } from './geometry'
import { fontOf, type TextArt } from './marks'

export const SLOTS = [
  { id: 'hl', name: 'Header left', row: 0, col: 0 },
  { id: 'hc', name: 'Header centre', row: 0, col: 1 },
  { id: 'hr', name: 'Header right', row: 0, col: 2 },
  { id: 'fl', name: 'Footer left', row: 1, col: 0 },
  { id: 'fc', name: 'Footer centre', row: 1, col: 1 },
  { id: 'fr', name: 'Footer right', row: 1, col: 2 },
] as const
export type SlotId = (typeof SLOTS)[number]['id']
export type SlotTexts = Record<SlotId, string>

export const MAX_SLOT_TEXT = 100
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16]
/** Distance from the page edge to the text, in points: ¼, ½ and 1 inch. */
export const EDGE = { small: 18, normal: 36, large: 72 } as const
export type Edge = keyof typeof EDGE

export type HeaderFooterOptions = {
  texts: SlotTexts
  font: Uint8Array
  size: number
  edge: Edge
  /** Number shown on the first page that gets one. */
  start: number
}

/** Fills in {n} (this page's number) and {total}. */
export const fillTokens = (text: string, n: number, total: number) =>
  text.replace(/\{(n|total)\}/gi, (_, token: string) => String(token.toLowerCase() === 'n' ? n : total))

export type SlotMark = { slot: SlotId; text: string; art: TextArt; rect: MarkRect; /** Text edges as viewed, in points from the page's left. */ left: number; right: number }

const LINE = 1.25 // line height, as in layoutText
const PAD = 0.08 // box padding, as in layoutText

const widths = new WeakMap<Uint8Array, Map<string, number>>()
/**
 * Text width at size 1: summed glyph advances without kerning, as layoutText and pdf-lib use.
 * Cached, because the tool lays out every page again on each keystroke.
 */
function widthOf(bytes: Uint8Array, text: string): number {
  let cache = widths.get(bytes)
  if (!cache || cache.size > 20_000) widths.set(bytes, (cache = new Map()))
  let em = cache.get(text)
  if (em === undefined) {
    const font = fontOf(bytes)
    cache.set(text, (em = font.layout(text).glyphs.reduce((sum, g) => sum + g.advanceWidth, 0) / font.unitsPerEm))
  }
  return em
}

/**
 * The texts for one page. `offset`: pages after the first numbered page, so numbering follows the
 * pages even when a range skips some. Text wider than the page is made smaller to fit.
 */
export function pageMarks(g: PageGeometry, offset: number, total: number, o: HeaderFooterOptions): SlotMark[] {
  const page = viewSize(g, 1)
  const m = Math.min(EDGE[o.edge], Math.min(page.width, page.height) * 0.1)
  return SLOTS.flatMap(({ id, row, col }) => {
    const text = fillTokens(o.texts[id], o.start + offset, total).trim()
    if (!text) return []
    const em = widthOf(o.font, text)
    const size = Math.min(o.size, (page.width - 2 * m) / em)
    const width = em * size
    // layoutText fits text to its box; this box gives exactly `size`.
    const h = (LINE * size) / (1 - 2 * PAD)
    const w = Math.max(h, width + 2 * PAD * h)
    const x = col === 0 ? m + width / 2 : col === 1 ? page.width / 2 : page.width - m - width / 2
    const y = row === 0 ? m + (LINE * size) / 2 : page.height - m - (LINE * size) / 2
    const c = fromView(g, 1, { x, y })
    const art: TextArt = { kind: 'text', font: o.font, lines: [text], color: [0, 0, 0] }
    return [{ slot: id, text, art, rect: { cx: c.x, cy: c.y, w, h }, left: x - width / 2, right: x + width / 2 }]
  })
}

/** Whether two texts in the same header or footer run into each other. */
export function hasOverlap(marks: SlotMark[]): boolean {
  const GAP = 4
  return marks.some((a, i) => {
    const b = marks[i + 1] // marks are in slot order, so neighbours are side by side
    return !!b && a.slot[0] === b.slot[0] && a.right + GAP > b.left
  })
}
