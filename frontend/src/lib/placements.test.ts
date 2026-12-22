import { expect, test } from 'vitest'
import { footprint, geometryOf, rectToView, type Rotation } from './geometry'
import { MIN_MARK, moveInView, resizeBy, resizeFromCorner } from './placements'

const page = (rotation: Rotation) => geometryOf([0, 0, 600, 800], rotation)
const mark = { cx: 300, cy: 400, w: 120, h: 40 }

test.each([0, 90, 180, 270] as Rotation[])('arrow-key moves follow what the viewer sees (rotation %s)', (r) => {
  const g = page(r)
  const before = rectToView(g, 1, mark)
  const right = rectToView(g, 1, moveInView(g, mark, 10, 0))
  const down = rectToView(g, 1, moveInView(g, mark, 0, 10))
  expect([right.left - before.left, right.top - before.top]).toEqual([10, 0])
  expect([down.left - before.left, down.top - before.top]).toEqual([0, 10])
})

test('moves stop at the page edge', () => {
  const g = page(90)
  const moved = moveInView(g, mark, 5000, 5000)
  const f = footprint(g, moved)
  expect(f.x).toBeGreaterThanOrEqual(0)
  expect(f.y).toBeGreaterThanOrEqual(0)
  expect([moved.w, moved.h]).toEqual([120, 40])
})

test('resizeBy keeps aspect ratio, a minimum size, and the page bounds', () => {
  const g = page(0)
  expect(resizeBy(g, mark, 1.5)).toMatchObject({ w: 180, h: 60, cx: 300, cy: 400 })
  const tiny = resizeBy(g, mark, 0.001)
  expect(tiny.h).toBeCloseTo(MIN_MARK)
  expect(tiny.w / tiny.h).toBeCloseTo(3)
  const huge = resizeBy(g, mark, 100)
  expect(huge.w).toBeLessThanOrEqual(600)
  expect(huge.w / huge.h).toBeCloseTo(3)
})

test('corner resize anchors the opposite corner and keeps aspect ratio', () => {
  const start = { left: 100, top: 100, width: 120, height: 40 }
  // Drag bottom-right outwards: top-left stays.
  expect(resizeFromCorner(start, { x: 1, y: 1 }, { x: 400, y: 150 }, 8)).toEqual({ left: 100, top: 100, width: 300, height: 100 })
  // Drag top-left: bottom-right (220, 140) stays.
  const r = resizeFromCorner(start, { x: -1, y: -1 }, { x: 40, y: 0 }, 8)
  expect([r.left + r.width, r.top + r.height]).toEqual([220, 140])
  expect(r.width / r.height).toBeCloseTo(3)
  // Dragging past the anchor can't invert; it stops at the minimum size.
  const min = resizeFromCorner(start, { x: 1, y: 1 }, { x: 0, y: 0 }, 8)
  expect(min.height).toBeCloseTo(8)
  expect([min.left, min.top]).toEqual([100, 100])
})
