// Phase 3, Step 5: the four tools together — keyboard only, phone, problem files, signed and form PDFs,
// accessibility in each state, and no document data leaving the device.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { PDFDocument, PDFSignature, PDFTextField } from 'pdf-lib'
import { addBytes, addFixtures, download, expectNoUploads, fixture, inspect, watchNetwork } from './helpers'

const PDF_TOOLS = [
  { slug: 'watermark', action: 'Add watermark and download' },
  { slug: 'page-numbers', action: 'Add to PDF and download' },
  { slug: 'pdf-to-images', action: /^Save (image|\d+ images)/ },
]
const MARK_TOOLS = PDF_TOOLS.slice(0, 2)

async function addImages(page: Page, ...names: string[]) {
  await page.locator('input[type=file]').setInputFiles(names.map((name) => ({ name, mimeType: 'image/png', buffer: fixture(name) })))
}

async function scan(page: Page) {
  await page.locator('main').waitFor()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  await expect(page.getByText('Loading tool…')).toHaveCount(0)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** Starts the export with the keyboard and returns the file. */
async function downloadByKeyboard(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name }).focus()
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  const { readFile } = await import('node:fs/promises')
  return new Uint8Array(await readFile((await (await dl).path())!))
}

test.describe('problem files', () => {
  for (const { slug, action } of PDF_TOOLS) {
    test(`${slug}: locked, damaged and non-PDF files are refused; a good file works after`, async ({ page }) => {
      await page.goto(`/${slug}`)
      for (const [file, message] of [['encrypted-password.pdf', 'password-protected'], ['corrupted.pdf', 'damaged'], ['not-a-pdf.pdf', "isn't a PDF"]]) {
        await addFixtures(page, file)
        await expect(page.getByRole('alert')).toContainText(message)
        await page.getByRole('button', { name: 'Remove' }).click()
      }
      await addFixtures(page, 'mixed.pdf')
      await expect(page.getByRole('button', { name: action })).toBeEnabled()
    })
  }
})

test.describe('signed and form PDFs', () => {
  for (const { slug, action } of MARK_TOOLS) {
    test(`${slug}: warns first; the signature field and fillable fields are kept`, async ({ page }) => {
      const net = watchNetwork(page)
      await page.goto(`/${slug}`)
      await addFixtures(page, 'signed.pdf')
      await expect(page.getByText(/that digital signature will no longer verify/)).toBeVisible()
      const signed = await download(page, action)
      expect((await PDFDocument.load(signed.bytes)).getForm().getFields().some((f) => f instanceof PDFSignature)).toBe(true)

      const doc = await PDFDocument.create()
      const field = doc.getForm().createTextField('name')
      field.addToPage(doc.addPage([595, 842]), { x: 50, y: 700, width: 200, height: 24 })
      field.setText('Ana Cruz')
      await page.getByRole('button', { name: 'Choose a different file' }).click()
      await addBytes(page, 'form.pdf', await doc.save())
      await expect(page.getByText(/They stay fillable/)).toBeVisible()
      const out = await PDFDocument.load((await download(page, action)).bytes)
      const kept = out.getForm().getField('name')
      expect(kept).toBeInstanceOf(PDFTextField)
      expect((kept as PDFTextField).getText()).toBe('Ana Cruz')
      expectNoUploads(net)
    })
  }
})

test.describe('keyboard only', () => {
  test('images to PDF: reorder with the drag handle, choose settings, save', async ({ page }) => {
    await page.goto('/images-to-pdf')
    await addImages(page, 'signature.png', 'signature-rotated.jpg')
    await expect(page.getByText('40 × 120 px')).toBeVisible()
    const live = page.locator('[id^="DndLiveRegion"]')
    await page.getByRole('button', { name: 'Reorder signature.png, position 1 of 2' }).focus()
    await page.keyboard.press('Space')
    await expect(live).toContainText('signature.png is over position 1 of 2.')
    // dnd-kit measures the list just after pick-up; retry until the move registers.
    await expect(async () => {
      await page.keyboard.press('ArrowDown')
      await expect(live).toContainText('signature.png is over position 2 of 2.', { timeout: 300 })
    }).toPass()
    await page.keyboard.press('Space')
    await expect(page.getByRole('button', { name: 'Reorder signature.png, position 2 of 2' })).toBeVisible()
    await page.getByRole('radio', { name: 'A4' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Letter' })).toBeChecked()
    // The tall photo is now first, then the wide image, on Letter
    expect((await inspect(await downloadByKeyboard(page, 'Create PDF and download'))).map((p) => p.box)).toEqual(['0,0,612,792', '0,0,792,612'])
  })

  test('PDF to images: take a page out, change the format, save', async ({ page }) => {
    await page.goto('/pdf-to-images')
    await addFixtures(page, 'memo-3-pages.pdf')
    await page.getByRole('button', { name: 'Page 2', exact: true }).focus()
    await page.keyboard.press('Space')
    await page.getByRole('radio', { name: 'PNG' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'JPG' })).toBeChecked()
    expect(Object.keys(unzipSync(await downloadByKeyboard(page, 'Save 2 images (ZIP)')))).toEqual(['memo-3-pages_page-1.jpg', 'memo-3-pages_page-3.jpg'])
  })

  test('watermark: choose the text, angle and position, save', async ({ page }) => {
    await page.goto('/watermark')
    await addFixtures(page, 'memo-3-pages.pdf')
    await page.getByRole('radio', { name: 'CONFIDENTIAL' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'DRAFT' })).toBeChecked()
    await page.getByLabel('Angle').focus()
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByLabel('Angle')).toHaveValue('40')
    await page.getByRole('radio', { name: 'Centre', exact: true }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Middle right' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Add watermark and download' })).toBeEnabled()
    expect((await inspect(await downloadByKeyboard(page, 'Add watermark and download')))[2].text).toContain('DRAFT')
  })

  test('page numbers: type a header, insert the number, save', async ({ page }) => {
    await page.goto('/page-numbers')
    await addFixtures(page, 'memo-3-pages.pdf')
    await page.getByRole('textbox', { name: 'Header left' }).focus()
    await page.keyboard.type('Annex ')
    await page.getByRole('button', { name: 'Page number', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'Header left' })).toBeFocused()
    await page.keyboard.type('!')
    await expect(page.getByRole('textbox', { name: 'Header left' })).toHaveValue('Annex {n}!')
    await expect(page.getByRole('button', { name: 'Add to PDF and download' })).toBeEnabled()
    expect((await inspect(await downloadByKeyboard(page, 'Add to PDF and download')))[1].text).toContain('Annex 2!')
  })
})

test.describe('accessibility (WCAG 2.1 A/AA) and phone width', () => {
  test.use({ viewport: { width: 375, height: 740 } })

  test('images to PDF in each state', async ({ page }) => {
    await page.goto('/images-to-pdf')
    expect(await scan(page), 'empty').toEqual([])
    await addImages(page, 'signature.png', 'not-a-pdf.pdf')
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByTestId('page-preview')).toBeVisible()
    expect(await scan(page), 'image, error, preview').toEqual([])
    await page.getByRole('radio', { name: 'Fit to image' }).check()
    expect(await scan(page), 'orientation disabled').toEqual([])
    expect(await noSideScroll(page)).toBe(true)
  })

  for (const { slug } of PDF_TOOLS) {
    test(`${slug}: empty and error states`, async ({ page }) => {
      await page.goto(`/${slug}`)
      expect(await scan(page), 'empty').toEqual([])
      await addFixtures(page, 'corrupted.pdf')
      await expect(page.getByRole('alert')).toBeVisible()
      expect(await scan(page), 'error').toEqual([])
    })
  }

  test('watermark: logo error', async ({ page }) => {
    await page.goto('/watermark')
    await addFixtures(page, 'memo-3-pages.pdf')
    await page.getByRole('radio', { name: 'Logo image' }).check()
    await page.getByTestId('logo-upload').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: fixture('not-a-pdf.pdf') })
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await scan(page)).toEqual([])
    expect(await noSideScroll(page)).toBe(true)
  })
})

test('a page saved as an image and turned back into a PDF keeps its shape', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/pdf-to-images')
  await addFixtures(page, 'mixed.pdf')
  await page.getByLabel('Pages to save').fill('2') // Letter portrait
  const image = await download(page, 'Save image')
  await page.goto('/images-to-pdf')
  await page.locator('input[type=file]').setInputFiles({ name: image.name, mimeType: 'image/png', buffer: Buffer.from(image.bytes) })
  await page.getByRole('radio', { name: 'Letter' }).check()
  await page.getByRole('radio', { name: 'None' }).check()
  const [p] = await inspect((await download(page, 'Create PDF and download')).bytes)
  expect(p.box).toBe('0,0,612,792')
  expectNoUploads(net)
})

test('images keep their colours and way up in the PDF; transparency becomes white', async ({ page }) => {
  // signature.png: transparent, blue frame, red block in the top-left 20% × 30%. The JPG is the same, turned 90° clockwise by EXIF.
  await page.goto('/images-to-pdf')
  await addImages(page, 'signature.png', 'signature-rotated.jpg')
  await page.getByRole('radio', { name: 'Fit to image' }).check()
  await page.getByRole('radio', { name: 'None' }).check()
  const pdf = await download(page, 'Create PDF and download')
  await page.goto('/pdf-to-images')
  await addBytes(page, 'images.pdf', pdf.bytes)
  const files = Object.values(unzipSync((await download(page, 'Save 2 images (ZIP)')).bytes))
  const colours = (data: Uint8Array, points: number[][]) =>
    page.evaluate(
      async ([bytes, pts]) => {
        const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
        const c = document.createElement('canvas')
        ;[c.width, c.height] = [bmp.width, bmp.height]
        const ctx = c.getContext('2d')!
        ctx.drawImage(bmp, 0, 0)
        return pts.map(([x, y]) => {
          const [r, g, b] = ctx.getImageData(Math.floor(x * bmp.width), Math.floor(y * bmp.height), 1, 1).data
          return r > 150 && g < 110 && b < 110 ? 'red' : r > 240 && g > 240 && b > 240 ? 'white' : 'other'
        })
      },
      [[...data], points] as const,
    )
  expect(await colours(files[0], [[0.1, 0.15], [0.9, 0.15]])).toEqual(['red', 'white'])
  expect(await colours(files[1], [[0.85, 0.1], [0.85, 0.9]])).toEqual(['red', 'white'])
})
