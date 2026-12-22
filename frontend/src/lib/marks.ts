/**
 * Shared mark content (images and typed text) and drawing marks onto the original PDF.
 *
 * Export draws onto the original document (loaded whole), so pages stay vector and forms and
 * bookmarks are kept. Text is laid out once by `layoutText`; the preview (MarkArtView) draws the
 * same glyph outlines at the same positions, so preview and export match.
 */
import fontkit from '@pdf-lib/fontkit'
import { concatTransformationMatrix, PDFDocument, popGraphicsState, pushGraphicsState, rgb, type PDFFont, type PDFImage } from 'pdf-lib'
import type { Placement } from './geometry'
import { normalizeRotation } from './pages'

export type RGB = [number, number, number] // 0–1

/** PNG or JPEG bytes, stretched to the mark box. `opacity` 0–1 (default 1). */
export type ImageArt = { kind: 'image'; bytes: Uint8Array; opacity?: number }
/**
 * Lines of text in a TrueType/OpenType font, centred and sized to fit the mark box.
 * `scales`: relative size per line (default 1 each), e.g. a smaller date under a stamp word.
 * `frame`: a border just inside the box edge, in the text colour (stamps).
 */
export type TextArt = { kind: 'text'; font: Uint8Array; lines: string[]; color: RGB; scales?: number[]; frame?: boolean; opacity?: number }
export type MarkArt = ImageArt | TextArt

type Font = ReturnType<typeof fontkit.create>

type TtfSubset = { glyf?: Uint8Array[]; offset: number; _addGlyph?: (gid: number) => number }
/**
 * fontkit's TrueType subsetter picks the short `loca` format for small subsets and halves every glyph
 * offset, which corrupts fonts whose glyph data has odd lengths (valid with long offsets; Inter has
 * hundreds). Browsers then drop those glyphs. Padding each copied glyph to an even length fixes it.
 * ponytail: patches a fontkit internal (pinned 1.1.1); the marks test decodes every subset glyph, so an upgrade that changes this fails there.
 */
export const subsetSafeFontkit: typeof fontkit = {
  ...fontkit,
  create(bytes: Uint8Array, postscriptName?: string) {
    const font = fontkit.create(bytes, postscriptName)
    const createSubset = font.createSubset.bind(font)
    font.createSubset = () => {
      const subset = createSubset() as unknown as TtfSubset
      const add = subset._addGlyph
      if (add)
        subset._addGlyph = function (this: TtfSubset, gid: number) {
          const r = add.call(this, gid)
          const i = this.glyf!.length - 1
          const g = this.glyf![i]
          if (g.length % 2) {
            // Same class as fontkit's own chunks (a Buffer, or its browser polyfill): its output stream requires it.
            const B = g.constructor as unknown as { concat(list: Uint8Array[]): Uint8Array; alloc(n: number): Uint8Array }
            this.glyf![i] = B.concat([g, B.alloc(1)])
            this.offset += 1
          }
          return r
        }
      return subset as unknown as ReturnType<typeof font.createSubset>
    }
    return font
  },
}

const parsedFonts = new WeakMap<Uint8Array, Font>()
/** Parsed font, cached per byte array. */
export function fontOf(bytes: Uint8Array): Font {
  let f = parsedFonts.get(bytes)
  if (!f) parsedFonts.set(bytes, (f = fontkit.create(bytes)))
  return f
}

/** Characters in `text` the font can't draw (each listed once). Check before export and tell the user. */
export function missingChars(font: Uint8Array, text: string): string[] {
  const f = fontOf(font)
  return [...new Set(text)].filter((ch) => !/\s/.test(ch) && !f.hasGlyphForCodePoint(ch.codePointAt(0)!))
}

export type TextLayout = {
  /** Font size in points of a line with scale 1. */
  size: number
  /**
   * Per line: left edge and baseline, in points from the box's top-left (y down), font size and
   * font units → points. Glyph advances in font units.
   */
  lines: { text: string; x: number; baseline: number; size: number; unit: number; glyphs: { path: string; advance: number }[] }[]
  /** Font units → points, for a line with scale 1. */
  unit: number
  /** Border (frame) stroke width in points; 0 without a frame. The stroke is centred `frame / 2` inside the box edge. */
  frame: number
}

const LINE_HEIGHT = 1.25
const PAD = 0.08 // of the box's shorter side
const FRAME_WIDTH = 0.05 // of the box's shorter side
const FRAME_PAD = 0.17 // text padding inside a frame, of the box's shorter side

/**
 * Fits the lines into a w × h box (points): largest size where every line (at its scale) and the
 * stacked line heights fit, each line centred. Widths are summed glyph advances — the same widths
 * pdf-lib writes to the PDF.
 */
export function layoutText(art: TextArt, w: number, h: number): TextLayout {
  const f = fontOf(art.font)
  const short = Math.min(w, h)
  const pad = (art.frame ? FRAME_PAD : PAD) * short
  const runs = art.lines.map((text, i) => {
    const glyphs = f.layout(text).glyphs.map((g) => ({ path: g.path.toSVG(), advance: g.advanceWidth }))
    return { text, glyphs, scale: art.scales?.[i] ?? 1, em: glyphs.reduce((s, g) => s + g.advance, 0) / f.unitsPerEm }
  })
  const totalScale = runs.reduce((s, r) => s + r.scale, 0) || 1
  const widest = Math.max(...runs.map((r) => r.em * r.scale), 1e-6)
  const size = Math.max(0, Math.min((w - 2 * pad) / widest, (h - 2 * pad) / (totalScale * LINE_HEIGHT)))
  let y = (h - totalScale * LINE_HEIGHT * size) / 2
  const capHalf = f.capHeight / f.unitsPerEm / 2 // centres capitals on each line
  return {
    size,
    unit: size / f.unitsPerEm,
    frame: art.frame ? FRAME_WIDTH * short : 0,
    lines: runs.map((r) => {
      const lineSize = size * r.scale
      const lineHeight = LINE_HEIGHT * lineSize
      const baseline = y + lineHeight / 2 + capHalf * lineSize
      y += lineHeight
      return { text: r.text, glyphs: r.glyphs, size: lineSize, unit: lineSize / f.unitsPerEm, x: (w - r.em * lineSize) / 2, baseline }
    }),
  }
}

/**
 * Box width at which a box of height `h` fits the text with the height, not the width, limiting
 * the font size: the widest line at that size plus padding. At least `h`, so padding stays as laid out.
 */
export function textWidthFor(art: TextArt, h: number): number {
  const l = layoutText(art, 1e6, h)
  const widest = Math.max(...l.lines.map((line) => line.glyphs.reduce((s, g) => s + g.advance, 0) * line.unit), 0)
  return Math.max(h, widest + 2 * (art.frame ? FRAME_PAD : PAD) * h)
}

/** `angle`: turns the mark about its centre, in degrees counter-clockwise as viewed (default 0). */
export type ExportMark = Placement<{ art: MarkArt; angle?: number }>

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8

/**
 * Returns a copy of the PDF with the marks drawn on their pages. The original bytes are not changed.
 * Each mark is drawn upright as the viewer sees the page (rotated with the page's /Rotate).
 */
export async function addMarks(bytes: Uint8Array, marks: ExportMark[]): Promise<Uint8Array> {
  if (!marks.length) throw new Error('Place at least one mark first.')
  for (const m of marks) {
    if (m.art.kind !== 'text') continue
    const missing = missingChars(m.art.font, m.art.lines.join(''))
    if (missing.length) throw new Error(`The font can't show: ${missing.join(' ')}. Remove these characters and try again.`)
  }

  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  doc.registerFontkit(subsetSafeFontkit)
  const images = new Map<Uint8Array, PDFImage>()
  const fonts = new Map<Uint8Array, PDFFont>()
  const pageCount = doc.getPageCount()

  for (const m of marks) {
    if (m.page < 0 || m.page >= pageCount) throw new Error('A mark is on a page that is not in this file.')
    const page = doc.getPage(m.page)
    const { cx, cy, w, h } = m.rect
    const r = (normalizeRotation(page.getRotation().angle) * Math.PI) / 180
    const [cos, sin] = [Math.round(Math.cos(r)), Math.round(Math.sin(r))]
    // Local space: origin at the mark centre, x right / y up as the viewer sees the page.
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(cos, sin, -sin, cos, cx, cy))
    if (m.angle) {
      const a = (m.angle * Math.PI) / 180
      page.pushOperators(concatTransformationMatrix(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0))
    }

    const art = m.art
    if (art.kind === 'image') {
      let img = images.get(art.bytes)
      if (!img) {
        if (isPng(art.bytes)) img = await doc.embedPng(art.bytes)
        else if (isJpeg(art.bytes)) img = await doc.embedJpg(art.bytes)
        else throw new Error('A mark image is not a PNG or JPEG.')
        images.set(art.bytes, img)
      }
      page.drawImage(img, { x: -w / 2, y: -h / 2, width: w, height: h, opacity: art.opacity ?? 1 })
    } else {
      let font = fonts.get(art.font)
      if (!font) fonts.set(art.font, (font = await doc.embedFont(art.font, { subset: true })))
      const layout = layoutText(art, w, h)
      const [color, opacity] = [rgb(...art.color), art.opacity ?? 1]
      const bw = layout.frame
      if (bw) page.drawRectangle({ x: -w / 2 + bw / 2, y: -h / 2 + bw / 2, width: w - bw, height: h - bw, borderWidth: bw, borderColor: color, borderOpacity: opacity })
      for (const line of layout.lines) {
        if (!line.text) continue
        page.drawText(line.text, { x: -w / 2 + line.x, y: h / 2 - line.baseline, size: line.size, font, color, opacity })
      }
    }
    page.pushOperators(popGraphicsState())
  }

  const out = await doc.save()
  // Verify by reopening before handing the file to the user.
  const check = await PDFDocument.load(out, { updateMetadata: false })
  if (check.getPageCount() !== pageCount) throw new Error('The new PDF failed a final check. Try again.')
  return out
}

/** What the user should know before adding marks to this file. */
export function markNotes(features: { signed: boolean; forms: boolean }): string[] {
  const notes: string[] = []
  if (features.signed) notes.push('Digitally signed. Adding marks changes the file, so that digital signature will no longer verify.')
  if (features.forms) notes.push('Has form fields. They stay fillable; a field can cover a mark placed under it.')
  return notes
}
