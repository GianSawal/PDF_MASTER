import { describe, expect, it } from 'vitest'
import { geometryOf, rectToView, viewSize } from './geometry'
import { ANCHORS, watermarkRect } from './watermark'

/** Bounds of the turned mark, as viewed. */
function bounds(g: ReturnType<typeof geometryOf>, aspect: number, l: Parameters<typeof watermarkRect>[2]) {
  const r = watermarkRect(g, aspect, l)
  const v = rectToView(g, 1, r)
  const a = (l.angle * Math.PI) / 180
  const [w, h] = [r.w * Math.abs(Math.cos(a)) + r.h * Math.abs(Math.sin(a)), r.w * Math.abs(Math.sin(a)) + r.h * Math.abs(Math.cos(a))]
  const [cx, cy] = [v.left + v.width / 2, v.top + v.height / 2]
  return { l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2, rect: r }
}

const pages = [0, 90, 180, 270].flatMap((rot) => [geometryOf([0, 0, 595, 842], rot), geometryOf([50, 70, 450, 570], rot)])

describe('watermarkRect', () => {
  it('stays inside the margins for every page rotation, crop, angle, position and shape', () => {
    for (const g of pages)
      for (const angle of [-90, -45, 0, 30, 45, 90])
        for (const anchor of ANCHORS)
          for (const aspect of [0.3, 1, 8]) {
            const page = viewSize(g, 1)
            const b = bounds(g, aspect, { size: 100, angle, anchor })
            expect(b.l).toBeGreaterThan(19.9)
            expect(b.t).toBeGreaterThan(19.9)
            expect(b.r).toBeLessThan(page.width - 19.9)
            expect(b.b).toBeLessThan(page.height - 19.9)
            expect(b.rect.w / b.rect.h).toBeCloseTo(aspect)
          }
  })

  it('anchors to the corner as viewed, also on a rotated page', () => {
    for (const g of pages) {
      const page = viewSize(g, 1)
      const m = Math.min(24, Math.min(page.width, page.height) * 0.05)
      const tl = bounds(g, 3, { size: 20, angle: 0, anchor: { col: 0, row: 0 } })
      expect([tl.l, tl.t].map((n) => Math.round(n * 100))).toEqual([m, m].map((n) => Math.round(n * 100)))
      const br = bounds(g, 3, { size: 20, angle: 0, anchor: { col: 2, row: 2 } })
      expect(br.r).toBeCloseTo(page.width - m)
      expect(br.b).toBeCloseTo(page.height - m)
    }
  })

  it('size is a percentage of the largest fit', () => {
    const at = (size: number) => watermarkRect(pages[0], 4, { size, angle: 45, anchor: { col: 1, row: 1 } }).w
    expect(at(50)).toBeCloseTo(at(100) / 2)
  })
})
