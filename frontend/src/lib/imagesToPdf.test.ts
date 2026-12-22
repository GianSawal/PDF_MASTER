import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { imagesToPdf, layoutImage, PAPER } from './imagesToPdf'
import { packPixels } from './pageImage'

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 2)

describe('layoutImage', () => {
  it('fills A4 portrait for a portrait image, keeping aspect ratio, centred', () => {
    const { page, image } = layoutImage(1000, 2000, { size: 'a4', orientation: 'auto', margin: 'none' })
    expect([page.width, page.height]).toEqual([...PAPER.a4])
    close(image.height, PAPER.a4[1])
    close(image.width, PAPER.a4[1] / 2)
    close(image.x, (PAPER.a4[0] - image.width) / 2)
    close(image.y, 0)
  })

  it('auto orientation turns the page for a landscape image', () => {
    const { page } = layoutImage(400, 300, { size: 'letter', orientation: 'auto', margin: 'none' })
    expect([page.width, page.height]).toEqual([792, 612])
  })

  it('forced orientation wins over the image shape', () => {
    expect(layoutImage(400, 300, { size: 'letter', orientation: 'portrait', margin: 'none' }).page).toEqual({ width: 612, height: 792 })
    expect(layoutImage(300, 400, { size: 'a4', orientation: 'landscape', margin: 'none' }).page.width).toBeCloseTo(PAPER.a4[1])
  })

  it('margins keep the image inside, on every side', () => {
    const { page, image } = layoutImage(500, 500, { size: 'a4', orientation: 'auto', margin: 'large' })
    close(image.width, page.width - 72)
    close(image.x, 36)
    expect(image.y).toBeGreaterThanOrEqual(36)
    close(image.y * 2 + image.height, page.height)
  })

  it('fit: page has the image shape, long side = A4 long side, margins included', () => {
    const { page, image } = layoutImage(3000, 1000, { size: 'fit', orientation: 'portrait', margin: 'small' })
    close(page.width, PAPER.a4[1])
    close(image.width, page.width - 36)
    close(image.width / image.height, 3)
    close(image.x, 18)
    close(image.y, 18)
  })
})

describe('imagesToPdf', () => {
  it('writes one page per image in order, with the laid-out sizes', async () => {
    const image = async (width: number, height: number) => ({ width, height, ...(await packPixels(new Uint8Array(width * height * 4), width, height)) })
    const bytes = await imagesToPdf([await image(20, 10), await image(10, 20)], { size: 'letter', orientation: 'auto', margin: 'none' })
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([
      [792, 612],
      [612, 792],
    ])
  })

  it('stops when cancelled', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(imagesToPdf([{ bytes: new Uint8Array(), width: 1, height: 1, kind: 'rgb' }], { size: 'a4', orientation: 'auto', margin: 'none' }, ac.signal)).rejects.toThrow('Cancelled')
  })

  it.each(['rgb', 'gray'] as const)('%s pixels come back exactly in an independent reader (pdf.js)', async (kind) => {
    const [w, h] = [16, 5]
    const rgba = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : ((kind === 'gray' ? i >> 2 : i) * 37) % 256))
    const packed = await packPixels(rgba, w, h)
    expect(packed.kind).toBe(kind)
    const bytes = await imagesToPdf([{ width: w, height: h, ...packed }], { size: 'fit', orientation: 'auto', margin: 'none' })
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, isOffscreenCanvasSupported: false }).promise
    const page = await pdf.getPage(1)
    const ops = await page.getOperatorList()
    const id = ops.argsArray[ops.fnArray.indexOf(pdfjs.OPS.paintImageXObject)][0] as string
    const img = await new Promise<{ width: number; height: number; data: Uint8Array }>((r) => page.objs.get(id, r))
    expect([img.width, img.height]).toEqual([w, h])
    const channels = img.data.length / (w * h)
    const rgb = (d: Uint8Array, n: number) => Array.from({ length: w * h }, (_, p) => [0, 1, 2].map((c) => d[p * n + (n === 1 ? 0 : c)]))
    expect(rgb(img.data, channels)).toEqual(rgb(rgba, 4))
    await pdf.loadingTask.destroy()
  })
})
