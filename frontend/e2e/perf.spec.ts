// Timing for large inputs. Run with: npm run perf   (results in test-results/perf-<browser>.json)
import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { png } from '../scripts/make-fixtures.mjs'
import { download } from './helpers'

const DIR = fileURLToPath(new URL('../fixtures/perf/', import.meta.url))
const TEXT = DIR + 'text-500-pages.pdf'
const SCAN = DIR + 'scan-40-pages.pdf'

async function makeBigFiles() {
  mkdirSync(DIR, { recursive: true })
  if (!existsSync(TEXT)) {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    for (let i = 1; i <= 500; i++) {
      const page = doc.addPage([595.28, 841.89])
      for (let line = 0; line < 40; line++) {
        page.drawText(`Page ${i}, line ${line + 1}: synthetic office text for timing tests only.`, { x: 50, y: 790 - line * 18, size: 11, font })
      }
    }
    writeFileSync(TEXT, await doc.save())
  }
  if (!existsSync(SCAN)) {
    // 150 dpi A4 greyscale with noise, which compresses poorly, like a real scan.
    const doc = await PDFDocument.create()
    for (let i = 0; i < 40; i++) {
      const noise = randomBytes(1240 * 1754) // true noise barely compresses, like real scanner grain
      const image = await doc.embedPng(png(1240, 1754, (x, y) => (noise[y * 1240 + x] % 64) + (y % 60 < 14 && x > 150 && x < 1100 ? 20 : 180)))
      doc.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 })
    }
    writeFileSync(SCAN, await doc.save())
  }
}

test('@perf large files', async ({ page, browserName }) => {
  test.setTimeout(15 * 60_000)
  await makeBigFiles()
  const results: Record<string, number | string> = {
    browser: browserName,
    textFile: `${(statSync(TEXT).size / 1e6).toFixed(1)} MB, 500 pages`,
    scanFile: `${(statSync(SCAN).size / 1e6).toFixed(1)} MB, 40 pages`,
  }
  const time = async (label: string, fn: () => Promise<unknown>) => {
    const t = Date.now()
    await fn()
    results[label] = (Date.now() - t) / 1000
  }
  const long = { timeout: 10 * 60_000 }

  await page.goto('/organize')
  await time('organize: open 500 pages (s)', async () => {
    await page.locator('input[type=file]').setInputFiles(TEXT)
    await expect(page.getByRole('heading', { name: '500 pages', exact: true })).toBeVisible(long)
  })
  await page.getByRole('button', { name: 'Select all' }).click()
  await page.getByRole('button', { name: '↻ Rotate right' }).click()
  await time('organize: rotate all + save 500 pages (s)', async () => {
    const out = await download(page, 'Save and download')
    expect(out.bytes.length).toBeGreaterThan(0)
  })

  await page.goto('/split')
  await page.locator('input[type=file]').setInputFiles(TEXT)
  await expect(page.getByText('500 pages ·')).toBeVisible(long)
  await page.getByLabel('Split every N pages').check()
  await page.getByLabel('Pages per file').fill('1')
  await time('split: 500 single-page files as ZIP (s)', async () => {
    const dl = page.waitForEvent('download', long)
    await page.getByRole('button', { name: /Split into 500 files/ }).click()
    await dl
  })

  await page.goto('/merge')
  await time('merge: open scan + 500-page text (s)', async () => {
    await page.locator('input[type=file]').setInputFiles([SCAN, TEXT])
    await expect(page.getByText('2 files · 540 pages in total')).toBeVisible(long)
  })
  await time('merge: export 540 pages (s)', async () => {
    const dl = page.waitForEvent('download', long)
    await page.getByRole('button', { name: 'Merge and download' }).click()
    const d = await dl
    results['merge: output size (MB)'] = +(statSync((await d.path())!).size / 1e6).toFixed(1)
  })
  if (browserName === 'chromium') {
    results['chromium JS heap after (MB)'] = await page.evaluate(() => Math.round(((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize) / 1e6))
  }

  mkdirSync('test-results', { recursive: true })
  writeFileSync(`test-results/perf-${browserName}.json`, JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
})

test('@perf large files, Phase 3 tools', async ({ page, browserName }) => {
  test.setTimeout(15 * 60_000)
  await makeBigFiles()
  const results: Record<string, number | string> = { browser: browserName }
  const long = { timeout: 10 * 60_000 }
  const time = async (label: string, fn: () => Promise<unknown>) => {
    const t = Date.now()
    await fn()
    results[label] = (Date.now() - t) / 1000
  }
  const save = async (label: string, button: string | RegExp) => {
    await expect(page.getByRole('button', { name: button })).toBeEnabled(long)
    await time(label, async () => {
      const dl = page.waitForEvent('download', long)
      await page.getByRole('button', { name: button }).click()
      results[`${label.replace(' (s)', '')}: output (MB)`] = +(statSync((await (await dl).path())!).size / 1e6).toFixed(1)
    })
  }

  await page.goto('/page-numbers')
  await page.locator('input[type=file]').setInputFiles(TEXT)
  await expect(page.getByRole('button', { name: 'Add to PDF and download' })).toBeEnabled(long)
  await time('page numbers: type 10 letters with 500 pages open (s)', async () => {
    await page.getByRole('textbox', { name: 'Header left' }).pressSequentially('Regional O')
    await expect(page.locator('[data-overlay-mark]')).toHaveCount(2)
  })
  await save('page numbers: 500 pages (s)', 'Add to PDF and download')

  await page.goto('/watermark')
  await page.locator('input[type=file]').setInputFiles(TEXT)
  await save('watermark: 500 pages (s)', 'Add watermark and download')

  await page.goto('/pdf-to-images')
  await page.locator('input[type=file]').setInputFiles(SCAN)
  await save('PDF to images: 40 scanned pages, PNG 150 DPI (s)', /^Save 40 images/)

  await page.goto('/images-to-pdf')
  // Playwright takes at most 50 MB of in-memory files, so these go to disk.
  const images = Array.from({ length: 20 }, (_, i) => `${DIR}scan-${i + 1}.png`)
  if (!images.every(existsSync)) {
    const noise = randomBytes(2480 * 3508)
    const image = png(2480, 3508, (x, y) => (noise[y * 2480 + x] % 64) + 180)
    for (const file of images) writeFileSync(file, image)
  }
  results['image size (MB)'] = +(statSync(images[0]).size / 1e6).toFixed(1)
  await time('images to PDF: open 20 images, 2480 × 3508 (s)', async () => {
    await page.locator('input[type=file]').setInputFiles(images)
    await expect(page.getByRole('button', { name: 'Create PDF and download' })).toBeEnabled(long)
  })
  await save('images to PDF: 20 images (s)', 'Create PDF and download')

  mkdirSync('test-results', { recursive: true })
  writeFileSync(`test-results/perf-phase3-${browserName}.json`, JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
})
