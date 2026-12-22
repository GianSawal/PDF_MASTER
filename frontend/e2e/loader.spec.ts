import { expect, test, type Page } from '@playwright/test'
import { PDFDocument, PDFHexString, StandardFonts } from 'pdf-lib'

async function samplePdf(pages = 2) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) doc.addPage([595.28, 841.89]).drawText(`Page ${i + 1}`, { x: 50, y: 750, size: 32, font })
  return doc.save()
}

/** A PDF with a Standard security handler whose password we don't know. */
async function encryptedPdf() {
  const doc = await PDFDocument.create()
  doc.addPage()
  const ctx = doc.context
  const hex = PDFHexString.of('ab'.repeat(32))
  ctx.trailerInfo.Encrypt = ctx.register(ctx.obj({ Filter: 'Standard', V: 1, R: 2, O: hex, U: hex, P: -4 }))
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of('01'.repeat(16)), PDFHexString.of('01'.repeat(16))])
  return doc.save({ useObjectStreams: false })
}

/** Runs loadPdf in the real browser bundle and reports the outcome. */
async function load(page: Page, bytes: Uint8Array | string, name = 'test.pdf', maxBytes?: number) {
  const data = typeof bytes === 'string' ? Array.from(new TextEncoder().encode(bytes)) : Array.from(bytes)
  return page.evaluate(
    async ({ data, name, maxBytes }) => {
      const { loadPdf } = await import('/src/lib/loadPdf.ts')
      try {
        const s = await loadPdf(new File([new Uint8Array(data)], name), maxBytes ?? undefined)
        const res = { ok: true, pageCount: s.pageCount, notes: s.notes, bytesIntact: s.bytes.length === data.length }
        await s.pdf.loadingTask.destroy()
        return res
      } catch (e) {
        return { ok: false, code: (e as { code?: string }).code, message: (e as Error).message }
      }
    },
    { data, name, maxBytes: maxBytes ?? null },
  )
}

test.skip(!!process.env.BASE_URL, 'imports app source modules; dev server only')
test.beforeEach(async ({ page }) => page.goto('/'))

test('loads a valid PDF and keeps the original bytes intact', async ({ page }) => {
  expect(await load(page, await samplePdf(3))).toEqual({ ok: true, pageCount: 3, notes: [], bytesIntact: true })
})

test('rejects password-protected PDFs', async ({ page }) => {
  expect(await load(page, await encryptedPdf())).toMatchObject({ ok: false, code: 'encrypted' })
})

test('rejects damaged PDFs', async ({ page }) => {
  expect(await load(page, '%PDF-1.7\n1 0 obj << /Type /Catalog >> garbage')).toMatchObject({ ok: false, code: 'corrupt' })
  const truncated = (await samplePdf()).slice(0, 300)
  expect(await load(page, truncated)).toMatchObject({ ok: false, code: 'corrupt' })
})

test('rejects non-PDF files and files over the size limit', async ({ page }) => {
  expect(await load(page, 'hello, this is a text file', 'notes.pdf')).toMatchObject({ ok: false, code: 'not-pdf' })
  expect(await load(page, await samplePdf(), 'big.pdf', 100)).toMatchObject({ ok: false, code: 'too-large' })
})

test('renders pages with extra rotation applied', async ({ page }) => {
  const data = Array.from(await samplePdf(1))
  const result = await page.evaluate(async (data) => {
    const { loadPdf } = await import('/src/lib/loadPdf.ts')
    const { renderPage } = await import('/src/lib/render.ts')
    const s = await loadPdf(new File([new Uint8Array(data)], 'a.pdf'))
    const ac = new AbortController()
    const upright = await renderPage(s.pdf, 0, 0, { width: 200, height: 200 }, ac.signal)
    const sideways = await renderPage(s.pdf, 0, 90, { width: 200, height: 200 }, ac.signal)
    const inked = (c: HTMLCanvasElement) =>
      c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 128)
    return {
      upright: upright!.style.height > upright!.style.width ? 'portrait' : 'landscape',
      sideways: sideways!.style.width > sideways!.style.height ? 'landscape' : 'portrait',
      hasInk: inked(upright!),
    }
  }, data)
  expect(result).toEqual({ upright: 'portrait', sideways: 'landscape', hasInk: true })
})
