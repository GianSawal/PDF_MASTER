import caveatInline from '@expo-google-fonts/caveat/600SemiBold/Caveat_600SemiBold.ttf?inline'
import dancingInline from '@expo-google-fonts/dancing-script/600SemiBold/DancingScript_600SemiBold.ttf?inline'
import greatVibesInline from '@expo-google-fonts/great-vibes/400Regular/GreatVibes_400Regular.ttf?inline'
import fontkit from '@pdf-lib/fontkit'
import { decodePDFRawStream, degrees, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, test } from 'vitest'
import { geometryOf, rectToView } from './geometry'
import { addMarks, fontOf, layoutText, missingChars, type TextArt } from './marks'
import { addPoint, checkUpload, imageBox, imageSize, MAX_UPLOAD_BYTES, smoothPath, sniffImage, strokeBounds, textBox } from './signature'

const load = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer())
const FONTS = { 'Dancing Script': await load(dancingInline), 'Great Vibes': await load(greatVibesInline), Caveat: await load(caveatInline) }

/** Minimal PNG header (signature + IHDR) for a w × h image. */
function pngHeader(w: number, h: number) {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w)
  new DataView(b.buffer).setUint32(20, h)
  return b
}
/** SOI, an APP0 segment, a fill byte, then SOF2 (progressive) for a w × h image. */
function jpegHeader(w: number, h: number) {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xff, 0xc2, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0, 0])
}

describe('strokes', () => {
  test('smoothPath: dot, line, and curves through midpoints ending at the last point', () => {
    expect(smoothPath([])).toBe('')
    expect(smoothPath([{ x: 1, y: 2 }])).toBe('M1 2L1.01 2')
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M0 0L10 0')
    expect(smoothPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toBe('M0 0Q10 0 10 5L10 10')
  })
  test('addPoint drops jitter closer than the minimum distance', () => {
    let s = addPoint([], { x: 0, y: 0 })
    s = addPoint(s, { x: 1, y: 0 })
    expect(s).toHaveLength(1)
    s = addPoint(s, { x: 2, y: 0 })
    expect(s).toHaveLength(2)
  })
  test('strokeBounds covers every stroke plus the pen', () => {
    expect(strokeBounds([], 2)).toBeNull()
    expect(strokeBounds([[{ x: 10, y: 20 }], [{ x: 30, y: 5 }, { x: 15, y: 40 }]], 2)).toEqual({ x: 8, y: 3, width: 24, height: 39 })
  })
})

describe('uploads', () => {
  test('type is read from the content, not the name', () => {
    expect(sniffImage(pngHeader(1, 1))).toBe('png')
    expect(sniffImage(jpegHeader(1, 1))).toBe('jpeg')
    expect(sniffImage(new TextEncoder().encode('%PDF-1.7'))).toBeNull()
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  })
  test('pixel size from PNG and JPEG headers, skipping segments and fill bytes', () => {
    expect(imageSize(pngHeader(640, 200))).toEqual({ width: 640, height: 200 })
    expect(imageSize(jpegHeader(1200, 300))).toEqual({ width: 1200, height: 300 })
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 2]))).toBeNull()
  })
  test('refuses wrong type, too many bytes, too many pixels and unreadable headers, with a message', () => {
    expect(checkUpload(pngHeader(800, 300))).toEqual({ ok: true, type: 'png', width: 800, height: 300 })
    const bad = (b: Uint8Array) => {
      const r = checkUpload(b)
      return r.ok ? '' : r.message
    }
    expect(bad(new TextEncoder().encode('GIF89a......'))).toMatch(/isn't a PNG or JPG/)
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1)
    big.set(pngHeader(10, 10))
    expect(bad(big)).toMatch(/larger than 10 MB/)
    expect(bad(pngHeader(10_000, 5_000))).toMatch(/too many pixels/)
    expect(bad(pngHeader(0, 10))).toMatch(/couldn't be read/)
  })
})

describe('default sizes', () => {
  test('images keep their aspect ratio inside 170 × 56 pt', () => {
    const wide = imageBox(1000, 100)
    expect(wide.w).toBeCloseTo(170)
    expect(wide.w / wide.h).toBeCloseTo(10)
    const tall = imageBox(100, 100)
    expect(tall.w).toBeCloseTo(56)
    expect(tall.h).toBeCloseTo(56)
  })
  test('typed names get a box the font size is limited by height, and long names are scaled down', () => {
    const art = (s: string): TextArt => ({ kind: 'text', font: FONTS['Dancing Script'], lines: [s], color: [0, 0, 0] })
    const short = textBox(art('Ana Cruz'))
    expect(short.h).toBe(56)
    // Same font size whether limited by width or height: the box fits the name.
    const l = layoutText(art('Ana Cruz'), short.w, short.h)
    expect(l.size).toBeCloseTo(layoutText(art('Ana Cruz'), 1e6, 56).size, 6)
    const long = textBox(art('Maria Concepcion Dela Cruz-Villanueva Santos'))
    expect(long.w).toBeCloseTo(255)
    expect(long.h).toBeLessThan(56)
  })
})

describe.each(Object.entries(FONTS))('%s', (name, font) => {
  test('is licensed under the SIL Open Font License', () => {
    const records = (fontOf(font) as unknown as { name: { records: unknown } }).name.records as { license?: Record<string, string> }
    expect(Object.values(records.license ?? {}).join(' ')).toMatch(/SIL Open Font License, Version 1\.1/)
  })

  test('shows Filipino and Spanish names', () => {
    expect(missingChars(font, 'Ñoño Peña-Dela Cruz, José Ü. 0123456789')).toEqual([])
  })

  test('exported text sits where the preview draws it on rotated and cropped pages, with a valid font subset', async () => {
    const doc = await PDFDocument.create()
    for (const [rotate, crop] of [[0], [90], [270, [40, 50, 500, 700]]] as [number, [number, number, number, number]?][]) {
      const p = doc.addPage([595.28, 841.89])
      p.setRotation(degrees(rotate))
      if (crop) p.setCropBox(...crop)
    }
    const art: TextArt = { kind: 'text', font, lines: ['Peña Santos'], color: [0.07, 0.09, 0.15] }
    const rect = { cx: 250, cy: 320, ...textBox(art) }
    const out = await addMarks(await doc.save(), [0, 1, 2].map((page) => ({ id: String(page), page, rect, art })))

    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await lib.getDocument({ data: out.slice(), verbosity: 0 }).promise
    const layout = layoutText(art, rect.w, rect.h)
    for (let n = 1; n <= 3; n++) {
      const page = await pdf.getPage(n)
      const items = (await page.getTextContent()).items.filter((t) => 'transform' in t)
      expect(items.length, `${name} page ${n}`).toBeGreaterThan(0)
      const first = items[0] as { transform: number[] }
      const vp = page.getViewport({ scale: 1 })
      const [x, y] = vp.convertToViewportPoint(first.transform[4], first.transform[5])
      const box = rectToView(geometryOf(page.view, page.rotate), 1, rect)
      expect(x, `${name} page ${n} x`).toBeCloseTo(box.left + layout.lines[0].x, 3)
      expect(y, `${name} page ${n} y`).toBeCloseTo(box.top + layout.lines[0].baseline, 3)
    }
    await pdf.loadingTask.destroy()

    // Every glyph in the embedded subset decodes.
    const back = await PDFDocument.load(out)
    const files = [...back.context.enumerateIndirectObjects()]
      .map(([, o]) => o)
      .filter((o) => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
      .map((d) => back.context.lookup((d as PDFDict).get(PDFName.of('FontFile2'))) as PDFRawStream)
    expect(files).toHaveLength(1)
    const sub = fontkit.create(decodePDFRawStream(files[0]).decode())
    for (let id = 0; id < sub.numGlyphs; id++) expect(() => sub.getGlyph(id).path, `${name} glyph ${id}`).not.toThrow()
    expect(out.length).toBeLessThan(80_000) // subset, not the whole font
  })
})
