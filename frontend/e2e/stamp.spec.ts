// Add stamp (Phase 2, Step 5). Released at /stamp.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import { addBytes, download, expectNoUploads, inspect as inspectPdf, watchNetwork } from './helpers'

// The device is in New York; stamps must still show Manila time.
test.use({ timezoneId: 'America/New_York' })

/** Page 1 A4 portrait · 2 Letter landscape · 3 A4 with /Rotate 90 and a crop box. */
async function sourcePdf() {
  const doc = await PDFDocument.create()
  doc.addPage([595.28, 841.89])
  doc.addPage([792, 612])
  const p = doc.addPage([595.28, 841.89])
  p.setRotation(degrees(90))
  p.setCropBox(40, 50, 500, 700)
  return doc.save()
}

/** Page text with runs of spaces collapsed (pdf.js adds an empty item at each line break). */
const inspect = async (bytes: Uint8Array) => (await inspectPdf(bytes)).map((p) => ({ ...p, text: p.text.replace(/\s+/g, ' ').trim() }))

async function open(page: Page) {
  await page.goto('/stamp')
  await expect(page.getByRole('heading', { name: 'Add stamp' })).toBeVisible()
  await addBytes(page, 'Memo 12.pdf', await sourcePdf())
  await expect(page.getByRole('heading', { name: '3 pages' })).toBeVisible()
  await expect(page.locator('[data-page-canvas] canvas')).toBeAttached()
  await expect(page.getByRole('button', { name: 'Place stamp' })).toBeEnabled() // font loaded
}

const option = (page: Page, name: string) => page.locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) })

async function placeCentre(page: Page) {
  await page.getByRole('button', { name: /^Place (stamp|another)$/ }).click()
  await page.getByRole('button', { name: 'place it in the centre' }).click()
}

async function goTo(page: Page, n: number) {
  await page.getByRole('button', { name: new RegExp(`^Page ${n}( ?,|$)`) }).click()
  await expect(page.getByText(`Page ${n} of 3`)).toBeVisible()
  await expect(page.locator(`[data-page-canvas][data-rendered^="${n - 1}@"] canvas`)).toBeAttached() // drawn, layout settled
}

/** Decoded content streams of each page. */
async function contents(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map((p) => {
    const c = p.node.lookup(PDFName.of('Contents'))
    if (!c) return '' // an empty page has no content stream
    const parts = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r as PDFRef)) : [c]
    return parts.map((st) => new TextDecoder().decode(decodePDFRawStream(st as PDFRawStream).decode())).join('\n')
  })
}

async function alphas(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  const states = doc.getPage(0).node.Resources()!.lookupMaybe(PDFName.of('ExtGState'), PDFDict)
  return (states?.entries() ?? []).flatMap(([, ref]) => {
    const gs = doc.context.lookup(ref, PDFDict)
    return ['ca', 'CA'].map((k) => (gs.get(PDFName.of(k)) as PDFNumber | undefined)?.asNumber()).filter((v) => v !== undefined)
  })
}

test('date and time: on by default for RECEIVED only, in Manila time shown in the settings', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T07:45:00Z'))
  await open(page)
  const date = page.getByLabel('Add date and time')
  await expect(page.getByRole('radio', { name: 'RECEIVED' })).toBeChecked()
  await expect(date).toBeChecked()
  await expect(page.getByText(/Philippine time \(Asia\/Manila, UTC\+8\)/)).toBeVisible()
  await expect(page.getByText('for example 15 Dec 2026, 3:45 PM PHT (UTC+8).')).toBeVisible()
  for (const name of ['APPROVED', 'FOR REVIEW', 'DRAFT', 'Custom text']) {
    await option(page, name).click()
    await expect(date, name).not.toBeChecked()
  }
  await option(page, 'RECEIVED').click()
  await expect(date).toBeChecked()
})

test('the time is taken when each stamp is placed, and preview and export match it', async ({ page }) => {
  const net = watchNetwork(page)
  await page.clock.setFixedTime(new Date('2026-12-15T07:45:00Z'))
  await open(page)
  await placeCentre(page)
  await page.clock.setFixedTime(new Date('2026-12-15T09:02:00Z')) // later, before the second stamp
  await goTo(page, 2)
  await placeCentre(page)
  await page.clock.setFixedTime(new Date('2026-12-16T01:00:00Z')) // export later still: no change to the stamps

  const { name, bytes } = await download(page, 'Download PDF')
  expect(name).toBe('Memo 12_stamped.pdf')
  const text = (await inspect(bytes)).map((p) => p.text)
  expect(text[0]).toBe('RECEIVED 15 Dec 2026, 3:45 PM PHT (UTC+8)')
  expect(text[1]).toBe('RECEIVED 15 Dec 2026, 5:02 PM PHT (UTC+8)')
  expect(text[2]).toBe('')
  expectNoUploads(net)
})

test('all pages: one click stamps every page at the same spot, and one undo removes them all', async ({ page }) => {
  await open(page)
  await option(page, 'APPROVED').click()
  await page.getByRole('radio', { name: 'All pages (3)' }).check()
  await page.getByRole('button', { name: 'Place stamp' }).click()
  await expect(page.getByRole('button', { name: 'place it in the centre' })).toBeVisible() // the hint bar resizes the page view
  const overlay = (await page.locator('[role="group"][aria-label^="Page "]').boundingBox())!
  await page.mouse.click(overlay.x + overlay.width * 0.8, overlay.y + overlay.height * 0.9) // bottom right
  await expect(page.getByRole('heading', { name: 'Placed (3)' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'APPROVED stamp placed on 3 pages: 1-3.' })).toBeAttached()

  // Bottom right on every page, whatever its size or rotation.
  for (const n of [2, 3]) {
    await goTo(page, n)
    // Both boxes read at one moment.
    const { x, y } = await page.evaluate(() => {
      const o = document.querySelector('[role="group"][aria-label^="Page "]')!.getBoundingClientRect()
      const m = document.querySelector('[data-mark]')!.getBoundingClientRect()
      return { x: (m.x + m.width / 2 - o.x) / o.width, y: (m.y + m.height / 2 - o.y) / o.height }
    })
    expect(x, `page ${n} x`).toBeCloseTo(0.8, 1)
    expect(y, `page ${n} y`).toBeCloseTo(0.9, 1)
  }

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('heading', { name: 'Placed (0)' })).toBeVisible()
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(page.getByRole('heading', { name: 'Placed (3)' })).toBeVisible()
  const { bytes } = await download(page, 'Download PDF')
  expect((await inspect(bytes)).map((p) => p.text)).toEqual(['APPROVED', 'APPROVED', 'APPROVED'])
})

test('page ranges: reuse the range rules, stamp only those pages', async ({ page }) => {
  await open(page)
  await option(page, 'DRAFT').click()
  await page.getByRole('radio', { name: 'These pages:' }).check()
  const pages = page.getByLabel('Pages to stamp')
  await pages.fill('2-5')
  await expect(page.getByText("Page 5 doesn't exist. This PDF has 3 pages.")).toBeVisible()
  await expect(pages).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('button', { name: 'Place stamp' })).toBeDisabled()
  await pages.fill('3, 2')
  await expect(page.getByText('Stamps pages 2-3.')).toBeVisible()
  await placeCentre(page) // clicked on page 1, which is not in the range
  await expect(page.getByRole('heading', { name: 'Placed (2)' })).toBeVisible()
  const { bytes } = await download(page, 'Download PDF')
  expect((await inspect(bytes)).map((p) => p.text)).toEqual(['', 'DRAFT', 'DRAFT'])
})

test('colour, opacity, size and custom text reach the PDF', async ({ page }) => {
  await open(page)
  await option(page, 'Custom text').click()
  const text = page.getByLabel('Stamp text')
  await text.fill('PAID 漢')
  await expect(page.getByRole('alert')).toHaveText(/can't show: 漢/)
  await expect(page.getByRole('button', { name: 'Place stamp' })).toBeDisabled()
  await text.fill('  PAID   IN FULL ')
  await option(page, 'Blue').click()
  await option(page, 'Small').click()
  await page.getByRole('slider', { name: /Opacity/ }).fill('50')
  await expect(page.getByText('50%')).toBeVisible()
  await placeCentre(page)
  await option(page, 'Large').click()
  await page.getByRole('button', { name: 'Place another' }).click()
  await expect(page.getByRole('button', { name: 'place it in the centre' })).toBeVisible() // the hint bar resizes the page view
  const o = (await page.locator('[role="group"][aria-label^="Page "]').boundingBox())!
  await page.mouse.click(o.x + o.width / 2, o.y + o.height * 0.2)
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  // Measured together, at the same zoom.
  const [small, large] = (await page.locator('[data-mark]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))).sort((a, b) => a - b)
  expect(large / small).toBeCloseTo(80 / 40, 1)
  await expect(page.getByRole('button', { name: 'PAID IN FULL stamp · page 1' }).first()).toBeVisible()

  const { bytes } = await download(page, 'Download PDF')
  expect((await inspect(bytes))[0].text).toBe('PAID IN FULL PAID IN FULL')
  const ops = (await contents(bytes))[0]
  expect(ops).toMatch(/0\.1 0\.25 0\.65 rg/) // blue text
  expect(ops).toMatch(/0\.1 0\.25 0\.65 RG/) // blue frame
  expect(await alphas(bytes)).toContain(0.5)
})

test('keyboard only: choose, place, nudge and download; no accessibility violations', async ({ page }) => {
  await open(page)
  await page.getByRole('radio', { name: 'RECEIVED' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'APPROVED' })).toBeChecked()
  await page.getByRole('button', { name: 'Place stamp' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'place it in the centre' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-mark][data-selected="true"]')).toBeFocused()
  await page.keyboard.press('Shift+ArrowDown')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
  const { bytes } = await download(page, 'Download PDF')
  expect((await inspect(bytes))[0].text).toBe('APPROVED')
})
