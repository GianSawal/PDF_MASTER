import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { degrees, PDFDocument } from 'pdf-lib'

/** Each file's pages get a distinct width so the merged order can be read back. */
async function pdf(widths: number[], rotateFirst = 0) {
  const doc = await PDFDocument.create()
  widths.forEach((w) => doc.addPage([w, 800]))
  if (rotateFirst) doc.getPage(0).setRotation(degrees(rotateFirst))
  return Buffer.from(await doc.save())
}

async function addFiles(page: Page, files: { name: string; buffer: Buffer }[]) {
  await page.locator('input[type=file]').setInputFiles(files.map((f) => ({ ...f, mimeType: 'application/pdf' })))
}

async function mergedPages(page: Page) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Merge and download' }).click()
  const dl = await downloadPromise
  const doc = await PDFDocument.load(await readFile((await dl.path())!))
  return {
    name: dl.suggestedFilename(),
    pages: doc.getPages().map((p) => `${Math.round(p.getWidth())}@${p.getRotation().angle}`),
  }
}

test('merges files in the displayed order, sends no data out, and supports reordering', async ({ page }) => {
  const external: string[] = []
  page.on('request', (r) => {
    if (!/^(http:\/\/localhost:\d+\/|blob:)/.test(r.url())) external.push(r.url())
    if (r.method() !== 'GET') external.push(`${r.method()} ${r.url()}`)
  })

  await page.goto('/merge')
  await expect(page.getByRole('button', { name: 'Merge and download' })).toHaveCount(0)
  await addFiles(page, [
    { name: 'alpha.pdf', buffer: await pdf([300, 310], 90) },
    { name: 'beta.pdf', buffer: await pdf([400]) },
    { name: 'gamma.pdf', buffer: await pdf([500, 510, 520]) },
  ])
  await expect(page.getByText('3 files · 6 pages in total')).toBeVisible()

  let out = await mergedPages(page)
  expect(out.name).toBe('alpha_merged.pdf')
  expect(out.pages).toEqual(['300@90', '310@0', '400@0', '500@0', '510@0', '520@0'])
  await expect(page.getByText('Merged 6 pages into alpha_merged.pdf.', { exact: true })).toBeVisible()

  // Button reorder: gamma up to the top.
  await page.getByRole('button', { name: 'Move gamma.pdf up' }).click()
  await page.getByRole('button', { name: 'Move gamma.pdf up' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Moved gamma.pdf to position 1 of 3.' })).toBeAttached()

  // Keyboard drag: move alpha (now 2nd) down to 3rd.
  await page.getByRole('button', { name: /Reorder alpha\.pdf/ }).focus()
  const live = page.locator('[aria-live="assertive"]')
  await page.keyboard.press('Space')
  await expect(live).toContainText('alpha.pdf is over position 2 of 3.')
  // dnd-kit measures the list just after pick-up; retry until the move registers (extra presses at the end are no-ops).
  await expect(async () => {
    await page.keyboard.press('ArrowDown')
    await expect(live).toContainText('alpha.pdf is over position 3 of 3.', { timeout: 300 })
  }).toPass()
  await page.keyboard.press('Space')
  await expect(live).toContainText('Dropped alpha.pdf at position 3 of 3.')
  await expect(page.getByRole('button', { name: 'Reorder alpha.pdf, position 3 of 3' })).toBeVisible()

  // Remove beta, rename output.
  await page.getByRole('button', { name: 'Remove beta.pdf' }).click()
  await page.getByLabel('Output file name').fill('Q3 bundle')
  out = await mergedPages(page)
  expect(out.name).toBe('Q3 bundle.pdf')
  expect(out.pages).toEqual(['500@0', '510@0', '520@0', '300@90', '310@0'])

  expect(external).toEqual([])
})

test('shows errors next to the affected file and blocks merging until resolved', async ({ page }) => {
  await page.goto('/merge')
  await addFiles(page, [
    { name: 'good.pdf', buffer: await pdf([300]) },
    { name: 'notes.pdf', buffer: Buffer.from('just some text') },
  ])
  const alert = page.getByRole('alert').filter({ hasText: 'notes.pdf' })
  await expect(alert).toContainText("isn't a PDF")
  await expect(page.getByRole('button', { name: 'Merge and download' })).toBeDisabled()
  await expect(page.getByText('Remove or retry the files with errors first.')).toBeVisible()

  await alert.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('Add at least two PDFs to merge.')).toBeVisible()
  await addFiles(page, [{ name: 'good2.pdf', buffer: await pdf([400]) }])
  await expect(page.getByRole('button', { name: 'Merge and download' })).toBeEnabled()
})

test('preview shows the selected file with page navigation', async ({ page }) => {
  await page.goto('/merge')
  await addFiles(page, [
    { name: 'one.pdf', buffer: await pdf([300]) },
    { name: 'two.pdf', buffer: await pdf([400, 500]) },
  ])
  await page.getByRole('button', { name: /two\.pdf/ }).filter({ hasText: '2 pages' }).click()
  await expect(page.getByText('of 2')).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('img', { name: 'Preview of page 2' }).locator('canvas')).toBeVisible()
})

test('works on a phone-sized screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/merge')
  await addFiles(page, [
    { name: 'a-very-long-file-name-for-a-supporting-document.pdf', buffer: await pdf([300]) },
    { name: 'b.pdf', buffer: await pdf([400]) },
  ])
  await expect(page.getByRole('button', { name: 'Merge and download' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
})
