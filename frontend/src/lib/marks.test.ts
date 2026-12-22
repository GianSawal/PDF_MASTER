import interInline from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?inline'
import fontkit from '@pdf-lib/fontkit'
import { decodePDFRawStream, degrees, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts } from 'pdf-lib'
import { describe, expect, test } from 'vitest'
import { geometryOf, rectToView, type MarkRect } from './geometry'
import { addMarks, layoutText, markNotes, missingChars, type ExportMark, type TextArt } from './marks'

const INTER = new Uint8Array(await (await fetch(interInline)).arrayBuffer()) // data: URL
const text = (lines: string[]): TextArt => ({ kind: 'text', font: INTER, lines, color: [0.8, 0, 0] })

async function pdfjs(bytes: Uint8Array) {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return lib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
}

/** One A4 page per case, with crop box and /Rotate. */
async function source(cases: { rotate: number; crop?: [number, number, number, number] }[]) {
  const doc = await PDFDocument.create()
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  for (const c of cases) {
    const p = doc.addPage([595.28, 841.89])
    p.drawText('Original text', { x: 60, y: 700, size: 12, font: helv })
    p.setRotation(degrees(c.rotate))
    if (c.crop) p.setCropBox(...c.crop)
  }
  return doc
}

describe('layoutText', () => {
  test('fits the widest line and all lines inside the padded box, centred', () => {
    const art = text(['RECEIVED', '15 Dec 2026, 3:45 PM'])
    const l = layoutText(art, 200, 60)
    const pad = 0.08 * 60
    for (const line of l.lines) {
      const width = line.glyphs.reduce((s, g) => s + g.advance, 0) * l.unit
      expect(line.x).toBeGreaterThanOrEqual(pad - 1e-6)
      expect(line.x + width).toBeLessThanOrEqual(200 - pad + 1e-6)
      expect(line.x * 2 + width).toBeCloseTo(200, 6) // centred
    }
    expect(l.lines[1].baseline - l.lines[0].baseline).toBeCloseTo(1.25 * l.size, 6)
    expect(2 * 1.25 * l.size).toBeLessThanOrEqual(60 - 2 * pad + 1e-6)
  })
})

describe('missingChars', () => {
  test('lists characters the font has no glyph for, once each; spaces are fine', () => {
    expect(missingChars(INTER, 'Ñoño Peña, 15 Dec')).toEqual([])
    expect(missingChars(INTER, 'Hi 漢 漢 😀')).toEqual(['漢', '😀'])
  })
  test('export refuses text the font cannot show', async () => {
    const doc = await source([{ rotate: 0 }])
    const marks: ExportMark[] = [{ id: 'a', page: 0, rect: { cx: 200, cy: 400, w: 120, h: 40 }, art: text(['漢字']) }]
    await expect(addMarks(await doc.save(), marks)).rejects.toThrow(/can't show: 漢 字/)
  })
})

describe('addMarks', () => {
  const CASES = [
    { rotate: 0 }, { rotate: 90 }, { rotate: 180 }, { rotate: 270 },
    { rotate: 0, crop: [50, 60, 400, 500] as [number, number, number, number] },
    { rotate: 90, crop: [50, 60, 400, 500] as [number, number, number, number] },
  ]

  test('text lands where the preview draws it, upright, on every rotation and crop (checked with pdf.js)', async () => {
    const doc = await source(CASES)
    const rect: MarkRect = { cx: 220, cy: 300, w: 150, h: 50 }
    const art = text(['Ñoño Peña'])
    const marks = CASES.map((_, i): ExportMark => ({ id: String(i), page: i, rect, art }))
    const out = await addMarks(await doc.save(), marks)
    const pdf = await pdfjs(out)
    const layout = layoutText(art, rect.w, rect.h)
    for (let i = 0; i < CASES.length; i++) {
      const page = await pdf.getPage(i + 1)
      const scale = 1.5
      const vp = page.getViewport({ scale })
      const item = (await page.getTextContent()).items.find((t) => 'str' in t && t.str.includes('Peña'))
      expect(item && 'str' in item ? item.str : '', `page ${i + 1}`).toBe('Ñoño Peña')
      if (!item || !('transform' in item)) throw new Error('no text')
      // Baseline start in view space, from pdf.js's own viewport…
      const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5])
      // …must equal the preview's: mark box in view space + layout offset.
      const g = geometryOf(page.view, page.rotate)
      const box = rectToView(g, scale, rect)
      expect(x, `page ${i + 1} x`).toBeCloseTo(box.left + layout.lines[0].x * scale, 3)
      expect(y, `page ${i + 1} y`).toBeCloseTo(box.top + layout.lines[0].baseline * scale, 3)
      // Upright on screen: text direction after the viewport transform points right.
      const [x2, y2] = vp.convertToViewportPoint(item.transform[4] + item.transform[0], item.transform[5] + item.transform[1])
      expect(x2 - x).toBeGreaterThan(0)
      expect(Math.abs(y2 - y)).toBeLessThan(1e-6)
    }
    await pdf.loadingTask.destroy()
  })

  test('keeps original content, forms and bookmarks; subsets the font; leaves the source bytes alone', async () => {
    const doc = await source([{ rotate: 0 }, { rotate: 0 }])
    doc.getForm().createTextField('name').addToPage(doc.getPage(0), { x: 60, y: 600, width: 200, height: 24 })
    // A one-entry outline (pdf-lib has no API for bookmarks).
    const ctx = doc.context
    const outlines = ctx.obj({ Type: 'Outlines', Count: 1 })
    const outlinesRef = ctx.register(outlines)
    const item = ctx.obj({ Title: PDFString.of('Second page'), Parent: outlinesRef, Dest: [doc.getPage(1).ref, PDFName.of('Fit')] })
    const itemRef = ctx.register(item)
    outlines.set(PDFName.of('First'), itemRef)
    outlines.set(PDFName.of('Last'), itemRef)
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef)
    const bytes = await doc.save()
    const copy = bytes.slice()

    const out = await addMarks(bytes, [{ id: 'a', page: 1, rect: { cx: 300, cy: 400, w: 160, h: 50 }, art: text(['RECEIVED']) }])
    expect(bytes).toEqual(copy)
    expect(out.length - bytes.length).toBeLessThan(60_000) // subset, not the 344 KB font

    const back = await PDFDocument.load(out)
    expect(back.getForm().getFields().map((f) => f.getName())).toEqual(['name'])
    const pdf = await pdfjs(out)
    expect((await pdf.getOutline())?.map((o) => o.title)).toEqual(['Second page'])
    const texts = async (n: number) => (await (await pdf.getPage(n)).getTextContent()).items.map((t) => ('str' in t ? t.str : '')).filter(Boolean)
    expect(await texts(1)).toEqual(['Original text'])
    expect(await texts(2)).toEqual(['Original text', 'RECEIVED'])
    await pdf.loadingTask.destroy()
  })

  test('a page whose content leaves the graphics state changed does not move the mark', async () => {
    const doc = await PDFDocument.create()
    const p = doc.addPage([595.28, 841.89])
    const raw = ctxStream(doc, '2 0 0 2 100 100 cm') // unbalanced: no q/Q
    p.node.set(PDFName.of('Contents'), raw)
    const out = await addMarks(await doc.save(), [{ id: 'a', page: 0, rect: { cx: 300, cy: 400, w: 160, h: 50 }, art: text(['HELLO']) }])
    const pdf = await pdfjs(out)
    const page = await pdf.getPage(1)
    const item = (await page.getTextContent()).items.find((t) => 'str' in t && t.str === 'HELLO')
    if (!item || !('transform' in item)) throw new Error('no text')
    const layout = layoutText(text(['HELLO']), 160, 50)
    expect(item.transform[4]).toBeCloseTo(300 - 80 + layout.lines[0].x, 3)
    await pdf.loadingTask.destroy()
  })

  test('the embedded font subset is valid: every glyph decodes (fontkit short-loca bug)', async () => {
    const doc = await source([{ rotate: 0 }])
    // Inter has many odd-length glyphs; these include several.
    const out = await addMarks(await doc.save(), [{ id: 'a', page: 0, rect: { cx: 300, cy: 400, w: 200, h: 60 }, art: text(['B2 RECEIVED', 'Peña 15 Dec 2026']) }])
    const back = await PDFDocument.load(out)
    const files = [...back.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter((o) => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
      .map((d) => back.context.lookup((d as PDFDict).get(PDFName.of('FontFile2'))) as PDFRawStream)
    expect(files).toHaveLength(1)
    const sub = fontkit.create(decodePDFRawStream(files[0]).decode())
    expect(sub.numGlyphs).toBeGreaterThan(15)
    for (let id = 0; id < sub.numGlyphs; id++) expect(() => sub.getGlyph(id).path, `glyph ${id}`).not.toThrow()
    const drawn = [...Array(sub.numGlyphs).keys()].filter((id) => (sub.getGlyph(id).path as unknown as { commands: unknown[] }).commands.length > 0)
    expect(drawn.length).toBeGreaterThan(15) // letters actually have outlines
  })

  test('rejects a mark on a page the file does not have', async () => {
    const doc = await source([{ rotate: 0 }])
    await expect(addMarks(await doc.save(), [{ id: 'a', page: 3, rect: { cx: 1, cy: 1, w: 9, h: 9 }, art: text(['x']) }])).rejects.toThrow(/not in this file/)
  })
})

function ctxStream(doc: PDFDocument, ops: string) {
  return doc.context.register(doc.context.stream(ops))
}

test('markNotes: signed and form files get a warning, others none', () => {
  expect(markNotes({ signed: false, forms: false })).toEqual([])
  expect(markNotes({ signed: true, forms: true })).toHaveLength(2)
})
