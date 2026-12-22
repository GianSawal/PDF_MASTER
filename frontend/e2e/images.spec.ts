// Images to PDF (Phase 3, Step 1). Released at /images-to-pdf.
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { download, expectNoUploads, fixture, watchNetwork } from './helpers'

async function addImages(page: Page, ...files: { name: string; fixture: string }[]) {
  await page.locator('input[type=file]').setInputFiles(files.map((f) => ({ name: f.name, mimeType: 'image/png', buffer: fixture(f.fixture) })))
}

const sizes = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])

test('images become pages in the shown order, EXIF orientation applied, nothing uploaded', async ({ page }) => {
  const offending = watchNetwork(page)
  await page.goto('/images-to-pdf')
  await expect(page.getByRole('heading', { name: 'Images to PDF' })).toBeVisible()
  await addImages(page, { name: 'wide.png', fixture: 'signature.png' }, { name: 'phone.jpg', fixture: 'signature-rotated.jpg' })
  // EXIF orientation 6 turns the 120 × 40 JPEG upright: 40 × 120
  await expect(page.getByText('40 × 120 px')).toBeVisible()
  await expect(page.getByText('240 × 80 px')).toBeVisible()

  await page.getByRole('button', { name: 'Move phone.jpg up' }).click()
  await expect(page.getByTestId('page-preview')).toBeVisible()

  const out = await download(page, 'Create PDF and download')
  expect(out.name).toBe('phone.pdf')
  // A4, auto orientation: portrait for the upright phone photo, landscape for the wide image
  expect(await sizes(out.bytes)).toEqual([
    [595, 842],
    [842, 595],
  ])
  expectNoUploads(offending)
})

test('Letter and Fit to image page sizes', async ({ page }) => {
  await page.goto('/images-to-pdf')
  await addImages(page, { name: 'wide.png', fixture: 'signature.png' })
  await expect(page.getByText('240 × 80 px')).toBeVisible()

  await page.getByRole('radio', { name: 'Letter' }).check()
  await page.getByRole('radio', { name: 'Portrait' }).check()
  expect(await sizes((await download(page, 'Create PDF and download')).bytes)).toEqual([[612, 792]])

  await page.getByRole('radio', { name: 'Fit to image' }).check()
  await expect(page.getByRole('radio', { name: 'Portrait' })).toBeDisabled()
  expect(await sizes((await download(page, 'Create PDF and download')).bytes)).toEqual([[842, 305]]) // 3:1 image inside small (18 pt) margins: 806 / 3 + 36
})

test('a file that is not an image shows an error beside it and blocks export until removed', async ({ page }) => {
  await page.goto('/images-to-pdf')
  await addImages(page, { name: 'ok.png', fixture: 'signature.png' }, { name: 'fake.png', fixture: 'not-a-pdf.pdf' })
  await expect(page.getByRole('alert').filter({ hasText: 'fake.png' })).toContainText("isn't a PNG or JPG")
  await expect(page.getByText('Remove the images with errors first.')).toBeVisible()
  await page.getByRole('alert').getByRole('button', { name: 'Remove' }).click()
  expect(await sizes((await download(page, 'Create PDF and download')).bytes)).toHaveLength(1)
})
