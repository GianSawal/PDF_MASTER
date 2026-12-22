import { degrees, PDFDocument } from 'pdf-lib'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  clampRect, footprint, fromView, geometryOf, rectFromView, rectToView, toView, viewSize,
  type PageGeometry, type Rotation,
} from './geometry'

const ROTATIONS: Rotation[] = [0, 90, 180, 270]
const SCALES = [0.5, 1, 1.37, 2.25]
type Case = { label: string; media: [number, number, number, number]; crop?: [number, number, number, number] }
const CASES: Case[] = [
  { label: 'A4', media: [0, 0, 595.28, 841.89] },
  { label: 'A4 with crop offset', media: [0, 0, 595.28, 841.89], crop: [50, 60, 400, 500] },
  { label: 'media box with negative origin', media: [-100, -50, 500, 700] },
  { label: 'Letter landscape with crop', media: [0, 0, 792, 612], crop: [36, 18, 700, 560] },
]

// pdf.js renders the preview, so the geometry must agree with its viewport exactly.
type PdfjsPage = { view: number[]; rotate: number; getViewport(o: { scale: number }): PdfjsViewport }
type PdfjsViewport = {
  width: number; height: number
  convertToViewportPoint(x: number, y: number): number[]
  convertToPdfPoint(x: number, y: number): number[]
}
const pages = new Map<string, PdfjsPage>()

beforeAll(async () => {
  const doc = await PDFDocument.create()
  for (const c of CASES) {
    for (const r of ROTATIONS) {
      const [x0, y0, x1, y1] = c.media
      const page = doc.addPage()
      page.setMediaBox(x0, y0, x1 - x0, y1 - y0)
      if (c.crop) page.setCropBox(c.crop[0], c.crop[1], c.crop[2], c.crop[3])
      page.setRotation(degrees(r))
    }
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const pdf = await pdfjs.getDocument({ data: await doc.save(), verbosity: 0 }).promise
  let n = 1
  for (const c of CASES) for (const r of ROTATIONS) pages.set(`${c.label}@${r}`, (await pdf.getPage(n++)) as unknown as PdfjsPage)
})

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe.each(CASES.flatMap((c) => ROTATIONS.map((r) => [`${c.label}, rotated ${r}`, c, r] as const)))('%s', (_, c, r) => {
  const page = () => pages.get(`${c.label}@${r}`)!
  const geom = (): PageGeometry => geometryOf(page().view, page().rotate)

  test('reads rotation and visible box like pdf.js', () => {
    expect(geom().rotation).toBe(r)
    const [x, y, w, h] = c.crop ?? [c.media[0], c.media[1], c.media[2] - c.media[0], c.media[3] - c.media[1]]
    expect(geom().box).toEqual({ x0: x, y0: y, x1: x + w, y1: y + h })
  })

  test.each(SCALES)('matches the pdf.js viewport at scale %s', (scale) => {
    const g = geom()
    const vp = page().getViewport({ scale })
    const size = viewSize(g, scale)
    close(size.width, vp.width)
    close(size.height, vp.height)
    const { x0, y0, x1, y1 } = g.box
    for (const p of [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x0 + 13.5, y: y1 - 40.25 }, { x: (x0 + x1) / 2, y: y0 + 7 }]) {
      const ours = toView(g, scale, p)
      const [vx, vy] = vp.convertToViewportPoint(p.x, p.y)
      close(ours.x, vx)
      close(ours.y, vy)
      const back = fromView(g, scale, ours)
      const [px, py] = vp.convertToPdfPoint(vx, vy)
      close(back.x, px)
      close(back.y, py)
      close(back.x, p.x)
      close(back.y, p.y)
    }
  })

  test('marks stay upright on screen and round-trip through the view', () => {
    const g = geom()
    const mark = { cx: g.box.x0 + 150, cy: g.box.y0 + 200, w: 120, h: 40 }
    const v = rectToView(g, 1.5, mark)
    close(v.width, 180) // width as seen, regardless of page rotation
    close(v.height, 60)
    const back = rectFromView(g, 1.5, v)
    for (const k of ['cx', 'cy', 'w', 'h'] as const) close(back[k], mark[k])
    // The PDF-space footprint maps onto exactly the view rectangle.
    const f = footprint(g, mark)
    const corners = [toView(g, 1.5, { x: f.x, y: f.y }), toView(g, 1.5, { x: f.x + f.width, y: f.y + f.height })]
    close(Math.min(corners[0].x, corners[1].x), v.left)
    close(Math.min(corners[0].y, corners[1].y), v.top)
    close(Math.abs(corners[0].x - corners[1].x), v.width)
    close(Math.abs(corners[0].y - corners[1].y), v.height)
  })

  test('clamping keeps marks on the visible page', () => {
    const g = geom()
    const inside = (m: ReturnType<typeof clampRect>) => {
      const f = footprint(g, m)
      expect(f.x).toBeGreaterThanOrEqual(g.box.x0 - 1e-9)
      expect(f.y).toBeGreaterThanOrEqual(g.box.y0 - 1e-9)
      expect(f.x + f.width).toBeLessThanOrEqual(g.box.x1 + 1e-9)
      expect(f.y + f.height).toBeLessThanOrEqual(g.box.y1 + 1e-9)
    }
    // Hanging off the bottom-left corner: moved in, size unchanged.
    const moved = clampRect(g, { cx: g.box.x0 - 30, cy: g.box.y0 - 30, w: 100, h: 50 })
    inside(moved)
    expect([moved.w, moved.h]).toEqual([100, 50])
    // Bigger than the page: shrunk to fit, aspect ratio kept.
    const huge = clampRect(g, { cx: 0, cy: 0, w: 5000, h: 2500 })
    inside(huge)
    close(huge.w / huge.h, 2)
    // Already inside: unchanged.
    const ok = { cx: (g.box.x0 + g.box.x1) / 2, cy: (g.box.y0 + g.box.y1) / 2, w: 40, h: 20 }
    expect(clampRect(g, ok)).toEqual(ok)
  })
})

test('rotation 90 sends the top-left corner of the page to the top-right of the view', () => {
  const g = geometryOf([0, 0, 100, 200], 90)
  expect(toView(g, 1, { x: 0, y: 200 })).toEqual({ x: 200, y: 0 })
  expect(viewSize(g, 1)).toEqual({ width: 200, height: 100 })
  expect(footprint(g, { cx: 50, cy: 100, w: 60, h: 20 })).toEqual({ x: 40, y: 70, width: 20, height: 60 })
})

test('geometryOf normalises reversed boxes and odd rotations', () => {
  expect(geometryOf([100, 200, 0, 0], -90)).toEqual({ box: { x0: 0, y0: 0, x1: 100, y1: 200 }, rotation: 270 })
  expect(geometryOf([0, 0, 1, 1], 450).rotation).toBe(90)
})
