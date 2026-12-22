// Phase 1 acceptance: every tool on the synthetic fixtures, outputs checked with an independent parser (pdf.js),
// reopened in the app, and no document data leaving the device.
import { expect, test } from '@playwright/test'
import { unzipSync } from 'fflate'
import { addBytes, addFixtures, download, expectNoUploads, inspect, watchNetwork } from './helpers'

const A4 = '0,0,595,842'
const A4_LAND = '0,0,842,595'
const LETTER = '0,0,612,792'
const LETTER_LAND = '0,0,792,612'
const CROP = '50,60,450,560'

test('merge: mixed sizes, rotation, crop box and scans keep their properties in the shown order', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/merge')
  await addFixtures(page, 'mixed.pdf', 'scanned.pdf', 'memo-3-pages.pdf')
  await expect(page.getByText('3 files · 11 pages in total')).toBeVisible()
  await page.getByRole('button', { name: 'Move memo-3-pages.pdf up' }).click()
  await page.getByRole('button', { name: 'Move memo-3-pages.pdf up' }).click()

  const out = await download(page, 'Merge and download')
  expect(out.name).toBe('memo-3-pages_merged.pdf')
  const pages = await inspect(out.bytes)
  expect(pages.map((p) => `${p.box}@${p.rotate}`)).toEqual([
    `${LETTER}@0`, `${LETTER}@0`, `${LETTER}@0`,
    `${A4}@0`, `${LETTER}@0`, `${A4_LAND}@0`, `${LETTER_LAND}@0`, `${A4}@90`, `${CROP}@0`,
    `${A4}@0`, `${A4}@0`,
  ])
  expect(pages[0].text).toContain('MEMORANDUM 2026-000 (synthetic) - page 1 of 3')
  expect(pages[3].text).toContain('1 - A4 portrait')
  expect(pages[8].text).toContain('Visible inside crop box')
  expect(pages[9].text.trim()).toBe('') // scanned: image only, still no text layer

  // Reopen the result in the app.
  await page.goto('/organize')
  await addBytes(page, out.name, out.bytes)
  await expect(page.getByRole('heading', { name: '11 pages', exact: true })).toBeVisible()
  expectNoUploads(net)
})

test('split: ranges ZIP keeps rotation, landscape and crop; extract keeps typed order', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/split')
  await addFixtures(page, 'mixed.pdf')
  await page.getByLabel('Page ranges').fill('5-6, 1, 3-4')
  const zip = await download(page, /Split into 3 files/)
  expect(zip.name).toBe('mixed_split.zip')
  const files = unzipSync(zip.bytes)
  expect(Object.keys(files)).toEqual(['mixed_pages-5-6.pdf', 'mixed_page-1.pdf', 'mixed_pages-3-4.pdf'])
  expect((await inspect(files['mixed_pages-5-6.pdf'])).map((p) => `${p.box}@${p.rotate}`)).toEqual([`${A4}@90`, `${CROP}@0`])
  expect((await inspect(files['mixed_page-1.pdf'])).map((p) => p.text)).toEqual([expect.stringContaining('1 - A4 portrait')])
  expect((await inspect(files['mixed_pages-3-4.pdf'])).map((p) => p.box)).toEqual([A4_LAND, LETTER_LAND])

  await page.getByLabel('Split every N pages').check()
  await page.getByLabel('Pages per file').fill('4')
  const every = unzipSync((await download(page, /Split into 2 files/)).bytes)
  expect(await Promise.all(Object.values(every).map(async (b) => (await inspect(b)).length))).toEqual([4, 2])

  await page.getByLabel('Extract pages').check()
  await page.getByLabel('Pages to extract').fill('6, 2')
  const one = await download(page, 'Extract and download')
  expect(one.name).toBe('mixed_pages-2_6.pdf')
  expect((await inspect(one.bytes)).map((p) => p.box)).toEqual([CROP, LETTER])
  expectNoUploads(net)
})

test('organize: rotations add to existing rotation, copies are independent, crop survives', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/organize')
  await addFixtures(page, 'mixed.pdf')
  const pageBtn = (n: number) => page.getByRole('button', { name: new RegExp(`^Page ${n} \\(`) })

  await pageBtn(5).click()
  await page.getByRole('button', { name: '↺ Rotate left' }).click() // 90 → 0
  await pageBtn(6).click()
  await page.getByRole('button', { name: '⧉ Duplicate' }).click()
  await pageBtn(7).click()
  await page.getByRole('button', { name: '↻ Rotate right' }).click() // copy of crop page → 90
  await pageBtn(2).click()
  await page.getByRole('button', { name: '✕ Delete' }).click()
  await pageBtn(1).click()
  await page.getByRole('button', { name: '↓ Move later' }).click()

  const out = await download(page, 'Save and download')
  const pages = await inspect(out.bytes)
  expect(pages.map((p) => `${p.box}@${p.rotate}`)).toEqual([
    `${A4_LAND}@0`, `${A4}@0`, `${LETTER_LAND}@0`, `${A4}@0`, `${CROP}@0`, `${CROP}@90`,
  ])
  expect(pages[1].text).toContain('1 - A4 portrait')
  expect(pages[3].text).toContain('5 - A4, /Rotate 90')
  expectNoUploads(net)
})

test('organize works on a scanned PDF', async ({ page }) => {
  await page.goto('/organize')
  await addFixtures(page, 'scanned.pdf')
  await page.getByRole('button', { name: '↻ Rotate right' }).click()
  const pages = await inspect((await download(page, 'Save and download')).bytes)
  expect(pages.map((p) => `${p.box}@${p.rotate}`)).toEqual([`${A4}@90`, `${A4}@0`])
})

test('problem files get specific messages beside each file in every tool', async ({ page }) => {
  const net = watchNetwork(page)
  await page.goto('/merge')
  await addFixtures(page, 'mixed.pdf', 'encrypted-password.pdf', 'encrypted-owner-only.pdf', 'corrupted.pdf', 'truncated.pdf', 'not-a-pdf.pdf')
  const alertFor = (name: string) => page.getByRole('alert').filter({ hasText: name })
  await expect(alertFor('encrypted-password.pdf')).toContainText('password-protected')
  await expect(alertFor('encrypted-owner-only.pdf')).toContainText('password-protected')
  await expect(alertFor('corrupted.pdf')).toContainText('damaged')
  await expect(alertFor('truncated.pdf')).toContainText('damaged')
  await expect(alertFor('not-a-pdf.pdf')).toContainText("isn't a PDF")
  await expect(page.getByRole('button', { name: 'Merge and download' })).toBeDisabled()

  for (const tool of ['split', 'organize']) {
    await page.goto(`/${tool}`)
    await addFixtures(page, 'encrypted-password.pdf')
    await expect(page.getByRole('alert')).toContainText('password-protected')
    await page.getByRole('button', { name: 'Remove' }).click()
    await addFixtures(page, 'mixed.pdf')
    await expect(page.getByText('6 pages').first()).toBeVisible()
  }
  expectNoUploads(net)
})
