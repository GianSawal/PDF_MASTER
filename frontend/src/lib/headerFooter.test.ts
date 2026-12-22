import interInline from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?inline'
import tinosInline from '@expo-google-fonts/tinos/400Regular/Tinos_400Regular.ttf?inline'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { geometryOf, rectToView, viewSize } from './geometry'
import { EDGE, fillTokens, hasOverlap, pageMarks, type HeaderFooterOptions, type SlotTexts } from './headerFooter'
import { addMarks, layoutText } from './marks'

const load = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer())
const [INTER, TINOS] = await Promise.all([load(interInline), load(tinosInline)])

const NONE: SlotTexts = { hl: '', hc: '', hr: '', fl: '', fc: '', fr: '' }
const opts = (texts: Partial<SlotTexts>, more: Partial<HeaderFooterOptions> = {}): HeaderFooterOptions => ({ texts: { ...NONE, ...texts }, font: INTER, size: 10, edge: 'normal', start: 1, ...more })
const A4 = geometryOf([0, 0, 595.28, 841.89], 0)

it('fillTokens', () => {
  expect(fillTokens('Page {n} of {total}', 3, 12)).toBe('Page 3 of 12')
  expect(fillTokens('{N}/{TOTAL} {other} {n}', 3, 12)).toBe('3/12 {other} 3')
})

describe('pageMarks', () => {
  it('numbers from the start number, by distance from the first numbered page', () => {
    const o = opts({ fc: '{n} of {total}' }, { start: 5 })
    expect(pageMarks(A4, 0, 20, o)[0].text).toBe('5 of 20')
    expect(pageMarks(A4, 3, 20, o)[0].text).toBe('8 of 20')
  })

  it('draws at the chosen font size, on the margins, for every page rotation and crop, also for one digit', () => {
    for (const rot of [0, 90, 180, 270])
      for (const box of [[0, 0, 595.28, 841.89], [50, 60, 450, 560]]) {
        const g = geometryOf(box, rot)
        const page = viewSize(g, 1)
        for (const text of ['1', 'Regional Office']) {
          const marks = pageMarks(g, 0, 1, opts({ hl: text, hc: text, hr: text, fl: text, fc: text, fr: text }))
          expect(marks).toHaveLength(6)
          for (const m of marks) {
            const v = rectToView(g, 1, m.rect)
            const line = layoutText(m.art, m.rect.w, m.rect.h)
            expect(line.size).toBeCloseTo(10)
            // Where the text really lands, from the shared layout
            const left = v.left + line.lines[0].x
            expect(left).toBeCloseTo(m.left)
            if (m.slot[1] === 'l') expect(left).toBeCloseTo(EDGE.normal)
            if (m.slot[1] === 'r') expect(m.right).toBeCloseTo(page.width - EDGE.normal)
            const baseline = v.top + line.lines[0].baseline
            if (m.slot[0] === 'h') expect(baseline).toBeLessThan(EDGE.normal + 12.5)
            else expect(baseline).toBeGreaterThan(page.height - EDGE.normal - 12.5)
          }
        }
      }
  })

  it('shrinks text that is wider than the page; skips empty texts', () => {
    const [m] = pageMarks(A4, 0, 1, opts({ hc: 'W'.repeat(100), fl: '   ' }))
    expect(m.left).toBeCloseTo(EDGE.normal)
    expect(m.right).toBeCloseTo(595.28 - EDGE.normal)
    expect(pageMarks(A4, 0, 1, opts({ fl: '  ' }))).toEqual([])
  })
})

it('hasOverlap: only within the same row', () => {
  const long = 'Department of Labor and Employment, Regional Office'
  expect(hasOverlap(pageMarks(A4, 0, 1, opts({ hl: long, hc: long })))).toBe(true)
  expect(hasOverlap(pageMarks(A4, 0, 1, opts({ hl: long, hr: long })))).toBe(false)
  expect(hasOverlap(pageMarks(A4, 0, 1, opts({ hr: long, fl: long })))).toBe(false)
})

it('both fonts export readable text, including ñ and ₱', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([595.28, 841.89])
  const src = await doc.save()
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  for (const font of [INTER, TINOS]) {
    const text = 'Peña – ₱1,250.00 “Page 1”'
    const out = await addMarks(src, pageMarks(A4, 0, 1, opts({ fc: text }, { font })).map((m) => ({ ...m, id: m.slot, page: 0 })))
    const pdf = await pdfjs.getDocument({ data: out.slice(), verbosity: 0 }).promise
    const items = (await (await pdf.getPage(1)).getTextContent()).items
    expect(items.map((t) => ('str' in t ? t.str : '')).join('')).toBe(text)
    await pdf.loadingTask.destroy()
  }
})
