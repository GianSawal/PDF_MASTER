import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { estimate, imageName, imageSizeFor, MAX_PIXELS, zipWriter } from './pdfToImages'

const A4 = { width: 595.28, height: 841.89 }

describe('imageSizeFor', () => {
  it('gives exact pixels for the DPI', () => {
    expect(imageSizeFor(A4, 150)).toEqual({ width: 1240, height: 1754, dpi: 150, reduced: false })
    expect(imageSizeFor({ width: 612, height: 792 }, 300)).toMatchObject({ width: 2550, height: 3300, reduced: false })
  })

  it('lowers the DPI of oversized pages, keeps their shape, and says so', () => {
    const s = imageSizeFor({ width: 2384, height: 3370 }, 300) // A0
    expect(s.reduced).toBe(true)
    expect(s.width * s.height).toBeLessThanOrEqual(MAX_PIXELS * 1.001)
    expect(s.width / s.height).toBeCloseTo(2384 / 3370, 3)
  })

  it('limits very long pages by side', () => {
    expect(imageSizeFor({ width: 20, height: 14400 }, 300).height).toBe(16384)
  })
})

it('estimate: memory follows the largest page, download follows all pages', () => {
  const o = { format: 'png', dpi: 150, quality: 85 } as const
  const [one, ten] = [estimate([A4], o), estimate(Array(10).fill(A4), o)]
  expect(ten.memory).toBe(one.memory)
  expect(ten.high).toBeCloseTo(one.high * 10)
  expect(estimate([A4], { ...o, format: 'jpeg' }).high).toBeLessThan(one.high)
  expect(estimate([], o)).toEqual({ memory: 0, low: 0, high: 0 })
})

it('names sort in page order', () => {
  expect(imageName('Memo', 3, 12, 'jpeg')).toBe('Memo_page-03.jpg')
  expect(imageName('Memo', 3, 9, 'png')).toBe('Memo_page-3.png')
})

it('zipWriter makes a readable ZIP', async () => {
  const z = zipWriter()
  const big = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 251)
  z.add('a.png', big)
  z.add('b.png', new Uint8Array([1, 2, 3]))
  const out = unzipSync(new Uint8Array(await z.finish().arrayBuffer()))
  expect(Object.keys(out)).toEqual(['a.png', 'b.png'])
  expect(out['a.png'].every((v, i) => v === big[i]) && out['a.png'].length === big.length).toBe(true)
  expect([...out['b.png']]).toEqual([1, 2, 3])
})
