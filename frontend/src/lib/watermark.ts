/** Watermark position and size, worked out per page from the settings. Pure (no DOM). */
import { fromView, viewSize, type MarkRect, type PageGeometry } from './geometry'
import { COLORS as STAMP_COLORS } from './stamp'

export const WATERMARK_PRESETS = ['CONFIDENTIAL', 'DRAFT', 'COPY'] as const
export const MAX_WATERMARK_TEXT = 60

export const WATERMARK_COLORS: typeof STAMP_COLORS = [{ id: 'grey', name: 'Grey', rgb: [0.4, 0.42, 0.45], css: 'rgb(102 107 115)' }, ...STAMP_COLORS]

/** Column and row on the page as viewed: 0 = left/top, 1 = middle, 2 = right/bottom. */
export type Anchor = { col: 0 | 1 | 2; row: 0 | 1 | 2 }
export const ANCHORS: (Anchor & { name: string })[] = (['Top', 'Middle', 'Bottom'] as const).flatMap((r, row) =>
  (['left', 'centre', 'right'] as const).map((c, col) => ({ name: row === 1 && col === 1 ? 'Centre' : `${r} ${c}`, col, row }) as Anchor & { name: string }),
)

/** Gap to the page edge in points (less on very small pages). */
const MARGIN = 24

export type WatermarkLayout = { /** Percent of the largest size that fits the page at this angle. */ size: number; /** Degrees, counter-clockwise as viewed. */ angle: number; anchor: Anchor }

/**
 * The mark's own box (before turning it by `angle`) for content of the given width ÷ height.
 * The turned box always stays inside the page margins, so mixed page sizes each get a fitting mark.
 */
export function watermarkRect(g: PageGeometry, aspect: number, { size, angle, anchor }: WatermarkLayout): MarkRect {
  const page = viewSize(g, 1)
  const m = Math.min(MARGIN, Math.min(page.width, page.height) * 0.05)
  const [cos, sin] = [Math.abs(Math.cos((angle * Math.PI) / 180)), Math.abs(Math.sin((angle * Math.PI) / 180))]
  // Bounds of a turned box of height 1
  const [bw, bh] = [aspect * cos + sin, aspect * sin + cos]
  const h = Math.min((page.width - 2 * m) / bw, (page.height - 2 * m) / bh) * (size / 100)
  const along = (pos: 0 | 1 | 2, total: number, extent: number) => m + extent / 2 + ((total - 2 * m - extent) * pos) / 2
  const c = fromView(g, 1, { x: along(anchor.col, page.width, bw * h), y: along(anchor.row, page.height, bh * h) })
  return { cx: c.x, cy: c.y, w: aspect * h, h }
}
