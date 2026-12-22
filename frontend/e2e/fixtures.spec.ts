import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFSignature } from 'pdf-lib'
import { checkUpload } from '../src/lib/signature'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url))

test.describe('fixtures are what they claim to be', () => {
  test('mixed.pdf: A4/Letter, portrait/landscape, rotated page, crop offset', async () => {
    const doc = await PDFDocument.load(fixture('mixed.pdf'))
    expect(
      doc.getPages().map((p) => {
        const crop = p.getCropBox()
        return `${Math.round(p.getWidth())}x${Math.round(p.getHeight())}@${p.getRotation().angle} crop ${crop.x},${crop.y},${crop.width}x${crop.height}`
      }),
    ).toEqual([
      '595x842@0 crop 0,0,595.28x841.89',
      '612x792@0 crop 0,0,612x792',
      '842x595@0 crop 0,0,841.89x595.28',
      '792x612@0 crop 0,0,792x612',
      '595x842@90 crop 0,0,595.28x841.89',
      '595x842@0 crop 50,60,400x500',
    ])
  })

  test('form fixtures: field types, and XFA with and without ordinary fields', async () => {
    const form = (await PDFDocument.load(fixture('form.pdf'))).getForm()
    expect(form.getFields()).toHaveLength(14)
    for (const [name, count] of [['form-xfa.pdf', 0], ['form-xfa-hybrid.pdf', 1]] as const) {
      const doc = await PDFDocument.load(fixture(name))
      expect(doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict).has(PDFName.of('XFA')), name).toBe(true) // before getForm(), which removes it
      expect(doc.getForm().getFields(), name).toHaveLength(count)
    }
  })

  test('scanned.pdf: each page is one image and no text', async () => {
    const doc = await PDFDocument.load(fixture('scanned.pdf'))
    for (const page of doc.getPages()) {
      const content = page.node.Contents()
      const stream = doc.context.lookup(content instanceof PDFRawStream ? content : (content as never as { get(i: number): never }).get(0))
      const ops = new TextDecoder().decode(
        stream instanceof PDFRawStream ? (await import('pdf-lib')).decodePDFRawStream(stream).decode() : new Uint8Array(),
      )
      expect(ops).toMatch(/\bDo\b/)
      expect(ops).not.toMatch(/\bTj\b|\bTJ\b|\bBT\b/)
      const xobjects = page.node.Resources()!.lookup(PDFName.of('XObject'))
      expect(xobjects).toBeDefined()
    }
  })

  test('marks-pages.pdf: every rotation, with and without a crop offset, and Letter landscape', async () => {
    const doc = await PDFDocument.load(fixture('marks-pages.pdf'))
    expect(
      doc.getPages().map((p) => {
        const c = p.getCropBox()
        return `${Math.round(p.getWidth())}x${Math.round(p.getHeight())}@${p.getRotation().angle} crop ${c.x},${c.y},${c.width}x${c.height}`
      }),
    ).toEqual([
      ...[0, 90, 180, 270].map((r) => `595x842@${r} crop 0,0,595.28x841.89`),
      ...[0, 90, 180, 270].map((r) => `595x842@${r} crop 50,60,400x500`),
      '792x612@0 crop 0,0,792x612',
    ])
  })

  test('signed.pdf: a signature field with a signature dictionary', async () => {
    const doc = await PDFDocument.load(fixture('signed.pdf'))
    const fields = doc.getForm().getFields()
    expect(fields.map((f) => [f.getName(), f instanceof PDFSignature])).toEqual([['Signature1', true]])
    const v = fields[0].acroField.dict.lookup(PDFName.of('V')) as unknown as { get(n: PDFName): unknown }
    expect(String(v.get(PDFName.of('SubFilter')))).toBe('/adbe.pkcs7.detached')
  })

  test('signature images: PNG with alpha, JPEG, and a JPEG with EXIF orientation 6', () => {
    const png = fixture('signature.png')
    expect(png[25]).toBe(6) // IHDR colour type: RGBA
    expect(checkUpload(png)).toEqual({ ok: true, type: 'png', width: 240, height: 80 })
    expect(checkUpload(fixture('signature.jpg'))).toEqual({ ok: true, type: 'jpeg', width: 120, height: 40 })
    const rotated = fixture('signature-rotated.jpg')
    expect(checkUpload(rotated)).toEqual({ ok: true, type: 'jpeg', width: 120, height: 40 }) // stored size; shown 40 × 120
    expect(rotated.subarray(2, 4)).toEqual(Buffer.from([0xff, 0xe1])) // APP1 right after SOI
    expect(rotated.subarray(6, 12).toString('latin1')).toBe('Exif\0\0')
    expect(rotated.indexOf(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))).toBeGreaterThan(0) // Orientation = 6
  })

  test('encrypted fixtures are refused by pdf-lib as encrypted', async () => {
    for (const name of ['encrypted-password.pdf', 'encrypted-owner-only.pdf']) {
      await expect(PDFDocument.load(fixture(name))).rejects.toThrow(/is encrypted/)
    }
  })
})

/** Opens a fixture in the real browser bundle. */
async function inBrowser<T>(page: Page, name: string, fn: string): Promise<T> {
  return page.evaluate(
    async ({ data, name, fn }) => {
      const file = new File([new Uint8Array(data)], name)
      return new Function('file', 'data', `return (${fn})(file, data)`)(file, new Uint8Array(data))
    },
    { data: Array.from(fixture(name)), name, fn },
  )
}

test.describe('in the browser', () => {
  test.skip(!!process.env.BASE_URL, 'imports app source modules; dev server only')
  test.beforeEach(async ({ page }) => page.goto('/'))

  test('AES-256 encryption is real: the right password decrypts the text', async ({ page }) => {
    const result = await inBrowser<string[]>(
      page,
      'encrypted-password.pdf',
      `async (file, data) => {
        const { openPdf, pdfjs } = await import('/src/lib/pdfjs.ts')
        const out = []
        try { await openPdf(data).promise; out.push('opened without password') } catch (e) { out.push(e.name) }
        const task = pdfjs.getDocument({ data: data.slice(), password: 'secret' })
        const pdf = await task.promise
        const text = await (await pdf.getPage(1)).getTextContent()
        out.push(text.items.map((i) => i.str).join(''))
        await task.destroy()
        return out
      }`,
    )
    expect(result).toEqual(['PasswordException', 'Encrypted fixture text'])
  })

  test('owner-only encryption opens without a password and decrypts', async ({ page }) => {
    const text = await inBrowser<string>(
      page,
      'encrypted-owner-only.pdf',
      `async (file, data) => {
        const { openPdf } = await import('/src/lib/pdfjs.ts')
        const task = openPdf(data)
        const pdf = await task.promise
        const t = await (await pdf.getPage(1)).getTextContent()
        await task.destroy()
        return t.items.map((i) => i.str).join('')
      }`,
    )
    expect(text).toBe('Owner-only fixture text')
  })

  for (const [name, expected] of [
    ['mixed.pdf', { ok: true, pageCount: 6 }],
    ['memo-3-pages.pdf', { ok: true, pageCount: 3 }],
    ['marks-pages.pdf', { ok: true, pageCount: 9 }],
    ['signed.pdf', { ok: true, pageCount: 1 }],
    ['scanned.pdf', { ok: true, pageCount: 2 }],
    ['encrypted-password.pdf', { ok: false, code: 'encrypted' }],
    ['encrypted-owner-only.pdf', { ok: false, code: 'encrypted' }],
    ['corrupted.pdf', { ok: false, code: 'corrupt' }],
    ['truncated.pdf', { ok: false, code: 'corrupt' }],
    ['not-a-pdf.pdf', { ok: false, code: 'not-pdf' }],
  ] as const) {
    test(`loader: ${name}`, async ({ page }) => {
      const result = await inBrowser(
        page,
        name,
        `async (file) => {
          const { loadPdf } = await import('/src/lib/loadPdf.ts')
          try { const s = await loadPdf(file); await s.pdf.loadingTask.destroy(); return { ok: true, pageCount: s.pageCount } }
          catch (e) { return { ok: false, code: e.code } }
        }`,
      )
      expect(result).toEqual(expected)
    })
  }

  test('rendering honours crop box and scanned pages show ink', async ({ page }) => {
    const sizes = await inBrowser<string[]>(
      page,
      'mixed.pdf',
      `async (file) => {
        const { loadPdf } = await import('/src/lib/loadPdf.ts')
        const { renderPage } = await import('/src/lib/render.ts')
        const s = await loadPdf(file)
        const ac = new AbortController()
        const out = []
        for (const i of [2, 4, 5]) {
          const c = await renderPage(s.pdf, i, 0, { scale: 1 }, ac.signal)
          out.push(c.style.width + 'x' + c.style.height)
        }
        await s.pdf.loadingTask.destroy()
        return out
      }`,
    )
    // A4 landscape; A4 with /Rotate 90 (shown landscape); crop box 400x500.
    // Exact CSS size (not rounded) so overlays line up with the canvas.
    expect(sizes).toEqual(['841.89pxx595.28px', '841.89pxx595.28px', '400pxx500px'])

    const dark = await inBrowser<number>(
      page,
      'scanned.pdf',
      `async (file) => {
        const { loadPdf } = await import('/src/lib/loadPdf.ts')
        const { renderPage } = await import('/src/lib/render.ts')
        const s = await loadPdf(file)
        const c = await renderPage(s.pdf, 0, 0, { width: 300 }, new AbortController().signal)
        const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        let n = 0
        for (let i = 0; i < px.length; i += 4) if (px[i] < 100) n++
        await s.pdf.loadingTask.destroy()
        return n / (px.length / 4)
      }`,
    )
    expect(dark).toBeGreaterThan(0.02)
  })
})
