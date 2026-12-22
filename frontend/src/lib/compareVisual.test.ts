import { describe, expect, it } from 'vitest'
import { diffPixels } from './compareVisual'

const [W, H] = [200, 160]
/** White page with filled rectangles [x, y, w, h, grey or rgb]. */
function page(...rects: [number, number, number, number, number | number[]][]) {
  const data = new Uint8ClampedArray(W * H * 4).fill(255)
  for (const [x, y, w, h, c] of rects)
    for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) data.set(typeof c === 'number' ? [c, c, c] : c, (py * W + px) * 4)
  return { data, width: W, height: H }
}
const regions = (a: ReturnType<typeof page>, b: ReturnType<typeof page>) =>
  diffPixels(a, b).regions.map((r) => [r.x * W, r.y * H, (r.x + r.w) * W, (r.y + r.h) * H].map(Math.round))

describe('diffPixels', () => {
  it('identical pages have no regions', () => {
    expect(regions(page([10, 10, 50, 10, 0]), page([10, 10, 50, 10, 0]))).toEqual([])
  })
  it('ignores one-pixel shifts, slight shades and specks', () => {
    expect(regions(page([10, 10, 50, 10, 0]), page([11, 11, 50, 10, 0]))).toEqual([])
    expect(regions(page([10, 10, 50, 10, 0]), page([10, 10, 50, 10, 30]))).toEqual([])
    expect(regions(page(), page([50, 50, 1, 2, 0]))).toEqual([])
  })
  it('finds a full stop, a bigger shift, and a colour change', () => {
    expect(regions(page(), page([50, 50, 3, 3, 0]))).toHaveLength(1)
    expect(regions(page([10, 10, 50, 10, 0]), page([14, 10, 50, 10, 0]))).not.toEqual([])
    expect(regions(page([10, 10, 50, 10, [200, 0, 0]]), page([10, 10, 50, 10, [0, 0, 200]]))).toEqual([[8, 8, 64, 24]])
  })
  it('separate changes are separate areas around the change; near ones join', () => {
    const got = regions(page([16, 16, 10, 10, 0]), page([120, 100, 10, 10, 0]))
    expect(got).toEqual([[16, 16, 32, 32], [120, 96, 136, 112]])
    expect(regions(page(), page([16, 16, 10, 10, 0], [36, 16, 10, 10, 0]))).toHaveLength(1)
  })
  it('the picture shows original-only ink in orange, revised-only in blue, the rest pale', () => {
    const { picture } = diffPixels(page([16, 16, 10, 10, 0], [60, 60, 9, 9, 0]), page([120, 100, 10, 10, 0], [60, 60, 9, 9, 0]))
    const at = (x: number, y: number) => [...picture.slice((y * W + x) * 4, (y * W + x) * 4 + 4)]
    expect(at(20, 20)).toEqual([194, 65, 12, 255])
    expect(at(124, 104)).toEqual([29, 78, 216, 255])
    expect(at(64, 64)).toEqual([153, 153, 153, 255])
    expect(at(1, 1)).toEqual([255, 255, 255, 255])
  })
})
