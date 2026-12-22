// Compare PDFs, text (Phase 4, Step 3). Unreleased: /__dev/compare.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expectNoUploads, fixture, previewToolsAvailable, watchNetwork } from './helpers'

test.skip(!previewToolsAvailable, 'unreleased tool')

/** One string per page; '\n' starts a new line. */
async function pdf(...pages: string[]) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const text of pages) doc.addPage([595, 842]).drawText(text, { x: 60, y: 760, size: 12, lineHeight: 16, font })
  return Buffer.from(await doc.save())
}
const filler = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1} stays the same in both versions.`).join('\n')
const ORIGINAL = ['Memorandum\nThe fee is 1500 pesos', 'Nothing changes on\nthis page', `${filler}\nSigned by Ana`]
const REVISED = ['Memorandum\nThe total fee is 2500 pesos', 'Nothing changes\non this page', `${filler}\nSigned by Ben`, 'A new last page']

const slot = (page: Page, name: 'Original' | 'Revised') => page.getByRole('region', { name: `${name} file` })
const put = (page: Page, name: 'Original' | 'Revised', file: string, buffer: Buffer) =>
  slot(page, name).locator('input[type=file]').setInputFiles({ name: file, mimeType: 'application/pdf', buffer })
const summary = (page: Page) => page.getByRole('region', { name: 'Summary' })
const text = (page: Page) => page.getByRole('region', { name: /^Text of page/ })

async function open(page: Page, a: Buffer, b: Buffer) {
  await page.goto('/__dev/compare')
  await put(page, 'Original', 'v1.pdf', a)
  await put(page, 'Revised', 'v2.pdf', b)
  await expect(summary(page)).toBeVisible({ timeout: 20_000 })
}
const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('changes, totals, unpaired page, next and previous, swap; nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page, await pdf(...ORIGINAL), await pdf(...REVISED))
  await expect(summary(page)).toContainText('3 changes on 2 pages')
  await expect(summary(page)).toContainText('3 pages compared · 3 words added · 2 words removed')
  await expect(summary(page)).toContainText('page 4, only in the Revised')
  const nav = page.getByRole('navigation', { name: 'Pages to check' })
  await expect(nav.getByRole('button')).toHaveText([/Page 1.*2 changes/, /Page 3.*1 change/, /Page 4.*Only in Revised/]) // not page 2: only its lines moved
  await expect(text(page).locator('ins')).toHaveText([/Added: .*total/, /Added: .*2500/])
  await expect(text(page).locator('del')).toHaveText([/Removed: .*1500/])

  const [next, prev] = [page.getByRole('button', { name: 'Next change' }), page.getByRole('button', { name: 'Previous change' })]
  await expect(prev).toBeDisabled()
  await next.click()
  await expect(page.getByText('Change 2 of 3')).toBeVisible()
  await next.click()
  await expect(page.getByText('Change 3 of 3')).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(text(page).locator('[data-current]')).toContainText('Ben')
  await expect(text(page).locator('[data-current]')).toBeInViewport() // it is at the end of a long page
  await nav.getByRole('button', { name: /Page 4/ }).click()
  await expect(text(page)).toContainText('A new last page')
  await expect(page.getByText(/Only the Revised has this page/)).toBeVisible()
  await prev.click() // back from a page without changes
  await expect(text(page).locator('[data-current]')).toContainText('Ben')

  await page.getByRole('button', { name: 'Swap files' }).click()
  await expect(slot(page, 'Original')).toContainText('v2.pdf')
  await expect(summary(page)).toContainText('2 words added · 3 words removed')
  await expect(summary(page)).toContainText('only in the Original')
  expectNoUploads(net)
})

test('identical files, scanned pages and bad files', async ({ page }) => {
  const memo = fixture('memo-3-pages.pdf')
  await open(page, memo, memo)
  await expect(summary(page)).toContainText('No text differences on the compared pages')
  await expect(page.getByRole('navigation', { name: 'Pages to check' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Choose a different file: Original' }).click()
  await expect(summary(page)).toHaveCount(0)
  await put(page, 'Original', 'bad.pdf', fixture('corrupted.pdf'))
  await expect(slot(page, 'Original').getByRole('alert')).toContainText('damaged')
  expect(await scan(page)).toEqual([])
  await slot(page, 'Original').getByRole('button', { name: 'Remove' }).click()

  await put(page, 'Original', 'scan.pdf', fixture('scanned.pdf'))
  await expect(summary(page)).toContainText('No text in one or both files: pages 1-2')
  await expect(page.getByText(/The Original has no text on this page/)).toBeVisible()
  await page.getByRole('button', { name: 'Choose a different file: Revised' }).click()
  await put(page, 'Revised', 'scan2.pdf', fixture('scanned.pdf'))
  await expect(summary(page)).toContainText('No text to compare')
})

test('keyboard: step through the changes', async ({ page }) => {
  await open(page, await pdf(...ORIGINAL), await pdf(...REVISED))
  await page.getByRole('button', { name: 'Next change' }).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Change 3 of 3')).toBeVisible()
  await expect(text(page).locator('[data-current]')).toBeInViewport()
})

for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 740 }]] as const) {
  test(`${name}: no WCAG A/AA violations, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('/__dev/compare')
    await expect(slot(page, 'Original')).toBeVisible()
    expect(await scan(page), 'empty').toEqual([])
    await open(page, await pdf(...ORIGINAL), await pdf(...REVISED))
    expect(await scan(page), 'results').toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
  })
}
