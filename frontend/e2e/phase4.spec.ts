// Phase 4, Step 5: problem files, signed forms, and the two tools used together.
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument, PDFSignature } from 'pdf-lib'
import { addBytes, addFixtures, download, expectNoUploads, fixture, watchNetwork } from './helpers'

const BAD = [['encrypted-password.pdf', 'password-protected'], ['encrypted-owner-only.pdf', 'password-protected'], ['corrupted.pdf', 'damaged'], ['truncated.pdf', 'damaged'], ['not-a-pdf.pdf', "isn't a PDF"]]

test('fill forms: locked, damaged and non-PDF files are refused; a good file works after', async ({ page }) => {
  await page.goto('/fill-forms')
  for (const [file, message] of BAD) {
    await addFixtures(page, file)
    await expect(page.getByRole('alert')).toContainText(message)
    await page.getByRole('button', { name: 'Remove' }).click()
  }
  await addFixtures(page, 'form.pdf')
  await expect(page.getByRole('button', { name: 'Download editable form' })).toBeEnabled()
})

const slot = (page: Page, name: string) => page.getByRole('region', { name: `${name} file` })
const put = (page: Page, name: string, file: string, buffer = fixture(file)) => slot(page, name).locator('input[type=file]').setInputFiles({ name: file, mimeType: 'application/pdf', buffer })

test('compare: a bad file in one slot leaves the other alone; a good file works after', async ({ page }) => {
  await page.goto('/compare')
  await put(page, 'Original', 'memo-3-pages.pdf')
  for (const [file, message] of BAD) {
    await put(page, 'Revised', file)
    await expect(slot(page, 'Revised').getByRole('alert')).toContainText(message)
    await expect(slot(page, 'Original')).toContainText('3 pages')
    await slot(page, 'Revised').getByRole('button', { name: 'Remove' }).click()
  }
  await put(page, 'Revised', 'mixed.pdf')
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('3 pages compared')
})

test('fill forms: a signed form warns first, can be filled, and keeps its signature field', async ({ page }) => {
  const doc = await PDFDocument.load(fixture('signed.pdf'))
  doc.getForm().createTextField('name').addToPage(doc.getPage(0), { x: 60, y: 300, width: 200, height: 20 })
  await page.goto('/fill-forms')
  await addBytes(page, 'signed-form.pdf', await doc.save())
  await expect(page.getByText(/that digital signature will no longer verify/)).toBeVisible()
  await page.getByRole('region', { name: 'List of fields' }).getByLabel('name').fill('Ana Cruz')
  const form = (await PDFDocument.load((await download(page, 'Download editable form')).bytes)).getForm()
  expect(form.getTextField('name').getText()).toBe('Ana Cruz')
  expect(form.getFields().some((f) => f instanceof PDFSignature)).toBe(true)
})

test('a filled, flattened form compared with the empty form shows exactly the answers', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/fill-forms')
  await addFixtures(page, 'form.pdf')
  const list = page.getByRole('region', { name: 'List of fields' })
  const empty = await download(page, 'Download flattened copy')
  await list.getByLabel('Full name').fill('Peña')
  await list.getByLabel('Place of work').fill('Baguio')
  const filled = await download(page, 'Download flattened copy')
  await page.goto('/compare')
  await put(page, 'Original', 'empty.pdf', Buffer.from(empty.bytes))
  await put(page, 'Revised', 'filled.pdf', Buffer.from(filled.bytes))
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('2 changes on 2 pages')
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('2 words added · 0 words removed')
  await page.getByRole('radio', { name: /^Visual/ }).check()
  await expect(page.getByRole('region', { name: 'Visual comparison' }).getByRole('status')).toHaveText('1 changed area on page 1')
  expectNoUploads(net)
})
