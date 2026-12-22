import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { readFile } from 'node:fs/promises'
import { degrees, PDFDocument } from 'pdf-lib'

/** Page i gets width 300+i (and page 2 a 90° rotation) so outputs can be read back. */
async function source(pages: number) {
  const doc = await PDFDocument.create()
  for (let i = 1; i <= pages; i++) doc.addPage([300 + i, 800])
  if (pages >= 2) doc.getPage(1).setRotation(degrees(90))
  return Buffer.from(await doc.save())
}

const describePdf = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => `${Math.round(p.getWidth()) - 300}${p.getRotation().angle ? '@' + p.getRotation().angle : ''}`)

async function open(page: Page, pages = 10, name = 'Report.pdf') {
  await page.goto('/split')
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer: await source(pages) })
  await expect(page.getByText(`${pages} pages ·`)).toBeVisible()
}

async function exportFile(page: Page, button: RegExp) {
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: button }).click()
  const d = await dl
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile((await d.path())!)) }
}

test('split by ranges makes one PDF per range in a ZIP, overlaps noted', async ({ page }) => {
  await open(page)
  await page.getByLabel('Page ranges').fill('1-3, 3, 8-10')
  await expect(page.getByText('This makes 3 separate PDFs')).toBeVisible()
  await expect(page.getByText('Page 3 is in more than one range')).toBeVisible()

  const out = await exportFile(page, /Split into 3 files/)
  expect(out.name).toBe('Report_split.zip')
  const files = unzipSync(out.bytes)
  expect(Object.keys(files)).toEqual(['Report_pages-1-3.pdf', 'Report_page-3.pdf', 'Report_pages-8-10.pdf'])
  expect(await describePdf(files['Report_pages-1-3.pdf'])).toEqual(['1', '2@90', '3'])
  expect(await describePdf(files['Report_page-3.pdf'])).toEqual(['3'])
  expect(await describePdf(files['Report_pages-8-10.pdf'])).toEqual(['8', '9', '10'])
  await expect(page.getByText('Created 3 PDFs in Report_split.zip.', { exact: true })).toBeVisible()
})

test('a single range downloads a PDF, not a ZIP', async ({ page }) => {
  await open(page)
  await page.getByLabel('Page ranges').fill('2-4')
  const out = await exportFile(page, /Split and download/)
  expect(out.name).toBe('Report_pages-2-4.pdf')
  expect(await describePdf(out.bytes)).toEqual(['2@90', '3', '4'])
})

test('invalid ranges explain the problem and block export', async ({ page }) => {
  await open(page)
  const field = page.getByLabel('Page ranges')
  const button = page.getByRole('button', { name: /Split and download/ })
  for (const [value, message] of [
    ['5-3', '“5-3” is reversed. Did you mean 3-5?'],
    ['1-12', "Page 12 doesn't exist. This PDF has 10 pages."],
    ['1, two', '“two” isn\'t a page or range'],
    ['0', 'Page numbers start at 1.'],
  ]) {
    await field.fill(value)
    await expect(page.locator('#split-input-hint')).toContainText(message)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(button).toBeDisabled()
  }
})

test('split every N pages; last file shorter', async ({ page }) => {
  await open(page, 7)
  await page.getByLabel('Split every N pages').check()
  await page.getByLabel('Pages per file').fill('3')
  const out = await exportFile(page, /Split into 3 files/)
  const files = unzipSync(out.bytes)
  expect(Object.keys(files)).toEqual(['Report_pages-1-3.pdf', 'Report_pages-4-6.pdf', 'Report_page-7.pdf'])
  expect(await describePdf(files['Report_page-7.pdf'])).toEqual(['7'])
})

test('extract: typed order kept, duplicates once, clicking pages edits the selection', async ({ page }) => {
  await open(page)
  await page.getByLabel('Extract pages').check()
  const field = page.getByLabel('Pages to extract')
  await field.fill('5, 1-2, 2')
  await expect(page.getByText("Page 2 is listed more than once. It's included once.")).toBeVisible()
  let out = await exportFile(page, /Extract and download/)
  expect(out.name).toBe('Report_pages-1-2_5.pdf')
  expect(await describePdf(out.bytes)).toEqual(['5', '1', '2@90'])

  // Clicking: deselect 1, select 9 → document order.
  await page.getByRole('button', { name: 'Page 1', exact: true }).click()
  await page.getByRole('button', { name: 'Page 9', exact: true }).click()
  await expect(field).toHaveValue('2, 5, 9')
  await expect(page.getByRole('button', { name: 'Page 9', exact: true })).toHaveAttribute('aria-pressed', 'true')
  out = await exportFile(page, /Extract and download/)
  expect(await describePdf(out.bytes)).toEqual(['2@90', '5', '9'])
})

test('custom name prefix and rejected file', async ({ page }) => {
  await open(page, 3)
  await page.getByLabel('Page ranges').fill('1')
  await page.getByLabel('Name prefix').fill('Incoming: memo')
  const out = await exportFile(page, /Split and download/)
  expect(out.name).toBe('Incoming_ memo_page-1.pdf')

  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 broken') })
  await expect(page.getByRole('alert')).toContainText("This PDF is damaged and can't be read.")
})

test('a long split can be cancelled and run again', async ({ page }) => {
  await open(page, 400)
  await page.getByLabel('Split every N pages').check()
  await page.getByLabel('Pages per file').fill('1')
  await page.getByRole('button', { name: /Split into 400 files/ }).click()
  await expect(page.getByText(/Creating file \d+ of 400/)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: /Split into 400 files/ })).toBeEnabled()
  await expect(page.getByText(/Created/)).toHaveCount(0)
})
