// PDF to images (Phase 3, Step 2). Released at /pdf-to-images.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { degrees, PDFDocument, rgb } from 'pdf-lib'
import { imageSize, sniffImage } from '../src/lib/signature'
import { addBytes, addFixtures, download, expectNoUploads, inspect, fixture, watchNetwork } from './helpers'

const open = (page: Page) => page.goto('/pdf-to-images')

/** Colour of a pixel, at a fraction of the image's width and height, decoded by the browser. */
const pixel = (page: Page, bytes: Uint8Array, fx: number, fy: number) =>
  page.evaluate(
    async ([data, x, y]) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(data)]))
      const c = document.createElement('canvas')
      ;[c.width, c.height] = [bmp.width, bmp.height]
      const ctx = c.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      return [...ctx.getImageData(Math.floor(bmp.width * x), Math.floor(bmp.height * y), 1, 1).data]
    },
    [[...bytes], fx, fy] as const,
  )

test('all pages as PNG at 150 DPI: exact sizes with rotation and crop, page order, nothing uploaded', async ({ page }) => {
  const offending = watchNetwork(page)
  await open(page)
  await addFixtures(page, 'mixed.pdf')
  const out = await download(page, /Save 6 images/)
  expect(out.name).toBe('mixed_images.zip')
  const files = unzipSync(out.bytes)
  expect(Object.keys(files)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `mixed_page-${n}.png`))

  const expected = (await inspect(new Uint8Array(fixture('mixed.pdf')))).map(({ box, rotate }) => {
    const [x0, y0, x1, y1] = box.split(',').map(Number)
    const wh = [x1 - x0, y1 - y0]
    return rotate % 180 ? wh.reverse() : wh
  })
  Object.values(files).forEach((data, i) => {
    expect(sniffImage(data)).toBe('png')
    const { width, height } = imageSize(data)!
    // inspect() rounds to whole points, so allow 2 px
    expect(Math.abs(width - (expected[i][0] * 150) / 72)).toBeLessThanOrEqual(2)
    expect(Math.abs(height - (expected[i][1] * 150) / 72)).toBeLessThanOrEqual(2)
  })
  expectNoUploads(offending)
})

test('one page as JPG: single file, right content and rotation, quality changes the size', async ({ page }) => {
  // Page 2 is /Rotate 90, with a red block at its unrotated bottom-left: shown at the top-left.
  const doc = await PDFDocument.create()
  doc.addPage([300, 400])
  const p2 = doc.addPage([300, 400])
  p2.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 0, 0) })
  for (let i = 0; i < 60; i++) p2.drawText('Quality check text', { x: 110 + (i % 3) * 5, y: 10 + i * 6, size: 7 })
  p2.setRotation(degrees(90))
  await open(page)
  await addBytes(page, 'Two.pdf', await doc.save())
  await page.getByLabel('Pages to save').fill('2')
  await page.getByRole('radio', { name: 'JPG' }).check()
  await page.getByRole('radio', { name: /300 DPI/ }).check()

  const high = await download(page, 'Save image')
  expect(high.name).toBe('Two_page-2.jpg')
  expect(sniffImage(high.bytes)).toBe('jpeg')
  expect(imageSize(high.bytes)).toEqual({ width: 1667, height: 1250 })
  const [r, g] = await pixel(page, high.bytes, 0.1, 0.1)
  expect(r).toBeGreaterThan(240)
  expect(g).toBeLessThan(20)
  expect((await pixel(page, high.bytes, 0.98, 0.98)).slice(0, 3).every((v) => v > 245)).toBe(true) // white, not black

  await page.getByLabel(/JPG quality/).fill('40')
  const low = await download(page, 'Save image')
  expect(low.bytes.length).toBeLessThan(high.bytes.length)
})

test('choosing pages: click, typed errors, empty selection', async ({ page }) => {
  await open(page)
  await addFixtures(page, 'memo-3-pages.pdf')
  await page.getByRole('button', { name: 'Page 2', exact: true }).click()
  await expect(page.getByLabel('Pages to save')).toHaveValue('1, 3')
  await page.getByLabel('Pages to save').fill('9')
  await expect(page.locator('#image-pages-hint')).toContainText("Page 9 doesn't exist")
  await expect(page.getByRole('button', { name: 'Save image' })).toBeDisabled()
  await page.getByLabel('Pages to save').fill('')
  await expect(page.getByRole('button', { name: 'Save image' })).toBeDisabled()
})

test('an oversized page is saved smaller, and the tool says so first', async ({ page }) => {
  const doc = await PDFDocument.create()
  doc.addPage([2384, 3370]) // A0
  await open(page)
  await addBytes(page, 'Poster.pdf', await doc.save())
  await expect(page.getByText(/Page 1 is too large for 150 DPI/)).toBeVisible()
  const { width, height } = imageSize((await download(page, 'Save image')).bytes)!
  expect(width * height).toBeLessThanOrEqual(16_020_000)
  expect(width / height).toBeCloseTo(2384 / 3370, 2)
})

test('cancel stops the export without a download, and it can run again', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (let i = 0; i < 40; i++) doc.addPage([595, 842]).drawText(`Page ${i + 1}`)
  await open(page)
  await addBytes(page, 'Long.pdf', await doc.save())
  await page.getByRole('radio', { name: /300 DPI/ }).check()
  let downloads = 0
  page.on('download', () => downloads++)
  await page.getByRole('button', { name: 'Save 40 images (ZIP)' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'Save 40 images (ZIP)' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(downloads).toBe(0)
  await page.getByLabel('Pages to save').fill('1-2')
  expect(Object.keys(unzipSync((await download(page, 'Save 2 images (ZIP)')).bytes))).toEqual(['Long_page-01.png', 'Long_page-02.png'])
})

test('no WCAG A/AA violations, and no sideways scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await open(page)
  await addFixtures(page, 'mixed.pdf')
  await page.getByRole('radio', { name: 'JPG' }).check()
  await page.getByRole('button', { name: 'Page 1', exact: true }).scrollIntoViewIfNeeded() // thumbnails render when seen
  await expect(page.locator('canvas').first()).toBeAttached()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
