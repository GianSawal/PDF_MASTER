import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { degrees, PDFDocument } from 'pdf-lib'

/** Page i has width 300+i; page 2 is already rotated 90°. */
async function source(pages = 5) {
  const doc = await PDFDocument.create()
  for (let i = 1; i <= pages; i++) doc.addPage([300 + i, 800])
  doc.getPage(1).setRotation(degrees(90))
  return Buffer.from(await doc.save())
}

async function open(page: Page, pages = 5) {
  await page.goto('/organize')
  await page.locator('input[type=file]').setInputFiles({ name: 'Minutes.pdf', mimeType: 'application/pdf', buffer: await source(pages) })
  await expect(page.getByRole('heading', { name: `${pages} pages`, exact: true })).toBeVisible()
}

const pageBtn = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`^Page ${n} \\(`) })

async function save(page: Page) {
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save and download' }).click()
  const d = await dl
  const doc = await PDFDocument.load(await readFile((await d.path())!))
  return { name: d.suggestedFilename(), pages: doc.getPages().map((p) => `${Math.round(p.getWidth()) - 300}@${p.getRotation().angle}`) }
}

test('rotate, duplicate, delete and move; export matches the shown order', async ({ page }) => {
  await open(page)
  // Rotate page 1 right.
  await pageBtn(page, 1).click()
  await page.getByRole('button', { name: '↻ Rotate right' }).click()
  await expect(pageBtn(page, 1)).toHaveAccessibleName('Page 1 (original page 1, rotated 90°)')

  // Duplicate page 2 and rotate only the copy left: copy ends up 90+(-90)=0 on top of its own 90.
  await pageBtn(page, 2).click()
  await page.getByRole('button', { name: '⧉ Duplicate' }).click()
  await expect(page.getByRole('heading', { name: '6 pages', exact: true })).toBeVisible()
  await expect(pageBtn(page, 3)).toHaveAccessibleName('Page 3 (original page 2, copy)')
  await pageBtn(page, 3).click()
  await page.getByRole('button', { name: '↺ Rotate left' }).click()

  // Delete original page 4 (now position 5), then move page 5 (original 5) earlier.
  await pageBtn(page, 5).click()
  await page.getByRole('button', { name: '✕ Delete' }).click()
  await pageBtn(page, 5).click()
  await page.getByRole('button', { name: '↑ Move earlier' }).click()

  await expect(page.getByText('Original page order: 1-2, 2, 5, 3')).toBeVisible()
  const out = await save(page)
  expect(out.name).toBe('Minutes_organized.pdf')
  expect(out.pages).toEqual(['1@90', '2@90', '2@0', '5@0', '3@0'])
})

test('multi-select with checkboxes and shift-click; undo and redo', async ({ page }) => {
  await open(page)
  await pageBtn(page, 2).click()
  await pageBtn(page, 4).click({ modifiers: ['Shift'] })
  await expect(page.getByRole('heading', { name: '3 pages selected' })).toBeVisible()
  await page.getByRole('button', { name: '✕ Delete' }).click()
  await expect(page.getByText('Original page order: 1, 5')).toBeVisible()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Original page order: 1-5')).toBeVisible()
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(page.getByText('Original page order: 1, 5')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()

  // Checkbox multi-select (touch-friendly), then rotate both.
  await page.getByRole('checkbox', { name: /Select Page 1 / }).check()
  await page.getByRole('checkbox', { name: /Select Page 5 / }).check()
  await page.getByRole('button', { name: '↺ Rotate left' }).click()
  expect((await save(page)).pages).toEqual(['1@270', '2@90', '3@0', '4@0', '5@270'])
})

test('keyboard: shortcuts and drag handle reorder', async ({ page }) => {
  await open(page)
  await pageBtn(page, 3).click()
  await page.keyboard.press('Delete')
  await expect(page.getByText('Original page order: 1-2, 4-5')).toBeVisible()
  await expect(pageBtn(page, 3)).toBeFocused() // focus moved to the page that took its place (original 4)
  await expect(pageBtn(page, 3)).toHaveAccessibleName('Page 3 (original page 4)')
  await page.keyboard.press('Control+z')
  await expect(page.getByText('Original page order: 1-5')).toBeVisible()
  await page.keyboard.press('Control+y')
  await expect(page.getByText('Original page order: 1-2, 4-5')).toBeVisible()

  // Keyboard drag: move first page down one slot.
  await page.getByRole('button', { name: /^Reorder Page 1 / }).focus()
  const live = page.locator('[aria-live="assertive"]')
  await page.keyboard.press('Space')
  await expect(live).toContainText('original page 1 is over position 1 of 4.')
  await expect(async () => {
    await page.keyboard.press('ArrowDown')
    await expect(live).toContainText('original page 1 is over position 2 of 4.', { timeout: 300 })
  }).toPass()
  await page.keyboard.press('Space')
  await expect(page.getByText('Original page order: 2, 1, 4-5')).toBeVisible()

  // Typing in the name field doesn't trigger shortcuts.
  await page.getByLabel('Output file name').fill('abc')
  await page.getByLabel('Output file name').press('Backspace')
  await expect(page.getByText('Original page order: 2, 1, 4-5')).toBeVisible()
})

test('cannot export zero pages; undo restores', async ({ page }) => {
  await open(page, 3)
  await page.getByRole('button', { name: 'Select all' }).click()
  await page.getByRole('button', { name: '✕ Delete' }).click()
  await expect(page.getByText('All pages are deleted. Use Undo to bring them back.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save and download' })).toBeDisabled()
  await expect(page.getByText('A PDF needs at least one page.')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Save and download' })).toBeEnabled()
})

test('preview follows rotation and the tray works on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 3)
  const canvas = page.getByRole('img', { name: 'Preview of page 1' }).locator('canvas')
  await expect(canvas).toBeVisible()
  const before = await canvas.boundingBox()
  await page.getByRole('button', { name: '↻ Rotate right' }).click()
  await expect.poll(async () => {
    const b = await canvas.boundingBox()
    return b && b.width > b.height // null while the canvas is being replaced
  }).toBe(before!.width < before!.height)

  await page.getByRole('button', { name: 'Hide' }).click()
  await expect(pageBtn(page, 1)).toBeHidden()
  await page.getByRole('button', { name: 'Show' }).click()
  await expect(pageBtn(page, 1)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
})
