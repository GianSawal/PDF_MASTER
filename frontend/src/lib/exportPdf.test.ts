import { degrees, PDFDict, PDFDocument, PDFName, PDFNumber, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { buildPdf } from './exportPdf'
import { duplicatePages, pagesOf, rotatePages, type PageRef } from './pages'

const A4: [number, number] = [595.28, 841.89]
const LETTER_L: [number, number] = [792, 612]

async function makeSource() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage(A4).drawText('A4 portrait', { x: 50, y: 700, font })
  doc.addPage(LETTER_L).drawText('Letter landscape', { x: 50, y: 500, font })
  doc.addPage(A4).setRotation(degrees(90))
  const cropped = doc.addPage(A4)
  cropped.setCropBox(50, 60, 400, 500)
  return doc.save()
}

async function makeInheritedRotation() {
  // Rotate set on the parent /Pages node, not on the page itself.
  const doc = await PDFDocument.create()
  doc.addPage(A4)
  doc.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(180))
  return doc.save({ useObjectStreams: false })
}

const describe = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => ({
    size: [Math.round(p.getWidth()), Math.round(p.getHeight())],
    rotation: p.getRotation().angle,
  }))

test('keeps page size, rotation and crop box; follows given order', async () => {
  const src = await makeSource()
  const pages = pagesOf('a', 4)
  const out = await buildPdf([pages[3], pages[1], pages[0], pages[2]], new Map([['a', src]]))
  expect(await describe(out)).toEqual([
    { size: [595, 842], rotation: 0 },
    { size: [792, 612], rotation: 0 },
    { size: [595, 842], rotation: 0 },
    { size: [595, 842], rotation: 90 },
  ])
  const crop = (await PDFDocument.load(out)).getPage(0).getCropBox()
  expect(crop).toEqual({ x: 50, y: 60, width: 400, height: 500 })
})

test('user rotation adds to the page own rotation', async () => {
  const src = await makeSource()
  const pages = pagesOf('a', 4)
  const rotated = rotatePages(pages, new Set([pages[2].id, pages[0].id]), 90)
  const out = await buildPdf(rotated, new Map([['a', src]]))
  expect((await describe(out)).map((p) => p.rotation)).toEqual([90, 0, 180, 0])
})

test('inherited rotation is preserved', async () => {
  const out = await buildPdf(pagesOf('r', 1), new Map([['r', await makeInheritedRotation()]]))
  expect((await describe(out))[0].rotation).toBe(180)
})

test('merges sources in the given order, interleaved', async () => {
  const a = pagesOf('a', 4)
  const b = pagesOf('b', 1)
  const out = await buildPdf([b[0], a[1], b[0], a[0]].map((p) => ({ ...p })), new Map([
    ['a', await makeSource()],
    ['b', await makeInheritedRotation()],
  ]))
  expect((await describe(out)).map((p) => `${p.size}/${p.rotation}`)).toEqual([
    '595,842/180', '792,612/0', '595,842/180', '595,842/0',
  ])
})

test('duplicated pages rotate independently and share resources', async () => {
  const src = await makeSource()
  let pages: PageRef[] = pagesOf('a', 4).slice(0, 1)
  pages = duplicatePages(pages, new Set([pages[0].id]))
  pages = rotatePages(pages, new Set([pages[1].id]), -90)
  const out = await buildPdf(pages, new Map([['a', src]]))
  const doc = await PDFDocument.load(out)
  expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 270])
  // Fonts/images are indirect objects shared by both pages, not copied twice.
  const fontRefs = doc.getPages().map((p) => String(p.node.Resources()?.lookup(PDFName.of('Font'), PDFDict).values()))
  expect(fontRefs[0]).toMatch(/\d+ 0 R/)
  expect(fontRefs[0]).toBe(fontRefs[1])
})

test('refuses to export zero pages or a missing source', async () => {
  await expect(buildPdf([], new Map())).rejects.toThrow(/at least one page/)
  await expect(buildPdf(pagesOf('x', 1), new Map())).rejects.toThrow(/missing/)
})
