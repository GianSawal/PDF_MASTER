import interInline from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?inline'
import { degrees, PDFDict, PDFDocument, PDFName, PDFNumber } from 'pdf-lib'
import { describe, expect, test } from 'vitest'
import { geometryOf, rectToView, samePlaceOn, viewSize, type PageGeometry } from './geometry'
import { addMarks, layoutText, textWidthFor } from './marks'
import { cleanStampText, dateByDefault, formatStampTime, PRESETS, stampArt } from './stamp'

const INTER = new Uint8Array(await (await fetch(interInline)).arrayBuffer())

describe('formatStampTime', () => {
  test('Manila time, in the agreed format, whatever the device time zone', () => {
    expect(formatStampTime(new Date('2026-12-15T07:45:00Z'))).toBe('15 Dec 2026, 3:45 PM PHT (UTC+8)')
    // UTC evening is already the next morning in Manila.
    expect(formatStampTime(new Date('2026-12-14T19:05:00Z'))).toBe('15 Dec 2026, 3:05 AM PHT (UTC+8)')
    expect(formatStampTime(new Date('2026-12-31T16:00:00Z'))).toBe('1 Jan 2027, 12:00 AM PHT (UTC+8)')
    expect(formatStampTime(new Date('2026-09-01T04:30:00Z'))).toBe('1 Sep 2026, 12:30 PM PHT (UTC+8)')
  })
  test('agrees with the time zone database for Asia/Manila across a year', () => {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
    for (let d = Date.UTC(2026, 0, 1, 0, 7); d < Date.UTC(2027, 0, 1); d += 37 * 3_600_000 + 11 * 60_000) {
      const p = Object.fromEntries(fmt.formatToParts(new Date(d)).map((x) => [x.type, x.value]))
      const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(p.month) - 1]
      expect(formatStampTime(new Date(d))).toBe(`${p.day} ${month} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod} PHT (UTC+8)`)
    }
  })
})

test('date is on by default for RECEIVED only', () => {
  expect(PRESETS.filter(dateByDefault)).toEqual(['RECEIVED'])
  expect(dateByDefault('custom')).toBe(false)
})

test('custom text is trimmed and inner spaces collapsed', () => {
  expect(cleanStampText('  PAID \n IN   FULL ')).toBe('PAID IN FULL')
  expect(cleanStampText('   ')).toBe('')
})

describe('stamp layout', () => {
  const time = new Date('2026-12-15T07:45:00Z')
  const art = stampArt(INTER, { text: 'RECEIVED', time, color: [0.75, 0.1, 0.12], opacity: 0.6 })

  test('word over a smaller date line, both inside the frame, box sized to the text', () => {
    expect(art.lines).toEqual(['RECEIVED', '15 Dec 2026, 3:45 PM PHT (UTC+8)'])
    const h = 56
    const w = textWidthFor(art, h)
    const l = layoutText(art, w, h)
    expect(l.frame).toBeCloseTo(0.05 * h)
    expect(l.lines[1].size).toBeCloseTo(0.42 * l.lines[0].size)
    // At this width the height limits the size: the same as an unlimited width.
    expect(l.size).toBeCloseTo(layoutText(art, 1e6, h).size, 6)
    for (const line of l.lines) {
      const width = line.glyphs.reduce((s, g) => s + g.advance, 0) * line.unit
      expect(line.x).toBeGreaterThan(l.frame)
      expect(line.x + width).toBeLessThan(w - l.frame + 1e-6)
    }
    expect(l.lines[1].baseline).toBeLessThan(h - l.frame)
    expect(l.lines[0].baseline - l.lines[0].size * 0.75).toBeGreaterThan(l.frame) // capital tops clear the frame
  })

  test('without a time: one line', () => {
    expect(stampArt(INTER, { text: 'DRAFT', time: null, color: [0, 0, 0], opacity: 1 }).lines).toEqual(['DRAFT'])
  })

  test('export: both lines where the preview draws them, frame and opacity, on rotated and cropped pages', async () => {
    const doc = await PDFDocument.create()
    for (const [rotate, crop] of [[0], [90], [180, [30, 40, 500, 700]]] as [number, [number, number, number, number]?][]) {
      const p = doc.addPage([595.28, 841.89])
      p.setRotation(degrees(rotate))
      if (crop) p.setCropBox(...crop)
    }
    const rect = { cx: 300, cy: 420, w: textWidthFor(art, 56), h: 56 }
    const out = await addMarks(await doc.save(), [0, 1, 2].map((page) => ({ id: String(page), page, rect, art })))

    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = await lib.getDocument({ data: out.slice(), verbosity: 0 }).promise
    const layout = layoutText(art, rect.w, rect.h)
    for (let n = 1; n <= 3; n++) {
      const page = await pdf.getPage(n)
      const items = (await page.getTextContent()).items.filter((t): t is typeof t & { str: string; transform: number[] } => 'str' in t && !!t.str.trim())
      expect(items.map((t) => t.str), `page ${n}`).toEqual(art.lines)
      const vp = page.getViewport({ scale: 1 })
      const box = rectToView(geometryOf(page.view, page.rotate), 1, rect)
      items.forEach((item, i) => {
        const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5])
        expect(x, `page ${n} line ${i} x`).toBeCloseTo(box.left + layout.lines[i].x, 3)
        expect(y, `page ${n} line ${i} y`).toBeCloseTo(box.top + layout.lines[i].baseline, 3)
        expect(Math.hypot(item.transform[0], item.transform[1]), `page ${n} line ${i} size`).toBeCloseTo(layout.lines[i].size, 3)
      })
    }
    await pdf.loadingTask.destroy()

    // Opacity: graphics states with fill (ca) and stroke (CA) alpha 0.6 are used.
    const back = await PDFDocument.load(out)
    const states = back.getPage(0).node.Resources()!.lookup(PDFName.of('ExtGState'), PDFDict)
    const alphas = states.entries().map(([, ref]) => back.context.lookup(ref, PDFDict)).map((gs) => [gs.get(PDFName.of('ca')), gs.get(PDFName.of('CA'))].map((v) => (v as PDFNumber | undefined)?.asNumber()))
    expect(alphas.flat().filter((a) => a !== undefined)).toContain(0.6)
    expect(alphas.some(([, stroke]) => stroke === 0.6)).toBe(true) // the frame
  })
})

describe('samePlaceOn', () => {
  const portrait = geometryOf([0, 0, 595.28, 841.89], 0)
  const landscape = geometryOf([0, 0, 595.28, 841.89], 90) // shown landscape
  const letterCropped = geometryOf([20, 30, 632, 822], 0)
  const centreFrac = (g: PageGeometry, r: { cx: number; cy: number; w: number; h: number }) => {
    const v = rectToView(g, 1, r)
    const s = viewSize(g, 1)
    return [(v.left + v.width / 2) / s.width, (v.top + v.height / 2) / s.height]
  }

  test('keeps the position as a fraction of the shown page, and the size', () => {
    const r = { cx: 450, cy: 120, w: 120, h: 50 } // bottom right of A4
    for (const to of [landscape, letterCropped]) {
      const out = samePlaceOn(portrait, r, to)
      expect(out.w).toBe(120)
      expect(out.h).toBe(50)
      const [a, b] = [centreFrac(portrait, r), centreFrac(to, out)]
      expect(b[0]).toBeCloseTo(a[0], 6)
      expect(b[1]).toBeCloseTo(a[1], 6)
    }
  })

  test('stays on a smaller page', () => {
    const tiny = geometryOf([0, 0, 200, 100], 0)
    const out = samePlaceOn(portrait, { cx: 590, cy: 10, w: 150, h: 60 }, tiny)
    expect(out.cx + out.w / 2).toBeLessThanOrEqual(200 + 1e-9)
    expect(out.cy - out.h / 2).toBeGreaterThanOrEqual(-1e-9)
  })
})
