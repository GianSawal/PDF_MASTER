// Compare PDFs, visual view (Phase 4, Step 4). Unreleased: /__dev/compare.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { expectNoUploads, fixture, previewToolsAvailable, watchNetwork } from './helpers'

test.skip(!previewToolsAvailable, 'unreleased tool')

type Spec = { size?: [number, number]; rotate?: number; box?: boolean; amount?: string }
async function pdf(...pages: Spec[]) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const { size = [600, 800], rotate = 0, box, amount = '1500' } of pages) {
    const p = doc.addPage(size)
    p.setRotation(degrees(rotate))
    for (let i = 0; i < 20; i++) p.drawText(`Paragraph ${i + 1} stays the same.`, { x: 60, y: 700 - i * 20, size: 12, font })
    p.drawText(`Fee: ${amount}`, { x: 60, y: 200, size: 12, font })
    if (box) p.drawRectangle({ x: 400, y: 100, width: 100, height: 60, color: rgb(0.8, 0.1, 0.1) })
  }
  return Buffer.from(await doc.save())
}

const put = (page: Page, name: 'Original' | 'Revised', buffer: Buffer) =>
  page.getByRole('region', { name: `${name} file` }).locator('input[type=file]').setInputFiles({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer })
const view = (page: Page) => page.getByRole('region', { name: 'Visual comparison' })
const status = (page: Page) => view(page).getByRole('status')

async function open(page: Page, a: Buffer, b: Buffer) {
  await page.goto('/__dev/compare')
  await put(page, 'Original', a)
  await put(page, 'Revised', b)
  await page.getByRole('radio', { name: /^Visual/ }).check()
  await expect(status(page)).toContainText('page 1', { timeout: 20_000 })
}
const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('changed areas are outlined where they are, in both modes; unpaired page; nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page, await pdf({}, {}), await pdf({ box: true, amount: '2500' }, {}, {}))
  await expect(status(page)).toHaveText('2 changed areas on page 1')
  const left = view(page).getByRole('region', { name: 'Original, page 1' })
  await expect(left.locator('[data-region]')).toHaveCount(2)
  await expect(view(page).getByRole('region', { name: 'Revised, page 1' }).locator('[data-region]')).toHaveCount(2)

  await page.getByRole('radio', { name: 'Differences' }).check()
  const diff = view(page).getByRole('region', { name: 'Differences on page 1' })
  // Red box: x 400–500 of 600, y 640–700 of 800 from the top
  const areas = await diff.locator('[data-region]').evaluateAll((els) =>
    els.map((el) => {
      const [p, r] = [el.parentElement!.getBoundingClientRect(), el.getBoundingClientRect()]
      return [(r.left - p.left) / p.width, (r.top - p.top) / p.height, (r.right - p.left) / p.width, (r.bottom - p.top) / p.height]
    }),
  )
  const box = areas.find((a) => a[0] > 0.5)!
  ;[400 / 600, 640 / 800, 500 / 600, 700 / 800].forEach((want, i) => expect(Math.abs(box[i] - want)).toBeLessThan(0.02))
  // and drawn in blue: only in the revised
  const colour = await diff.locator('canvas').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width * 0.75, c.height * 0.84, 1, 1).data])
  expect(colour).toEqual([29, 78, 216, 255])

  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(status(page)).toHaveText('No visible differences on page 2')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(status(page)).toHaveText('Page 3 is in one file only')
  await expect(view(page)).toContainText('Only the Revised has this page')
  await page.getByRole('radio', { name: 'Side by side' }).check()
  await expect(view(page)).toContainText('The Original has no page 3.')
  expectNoUploads(net)
})

test('side by side: both pages keep the same zoom and scroll position', async ({ page }) => {
  await open(page, await pdf({}), await pdf({ size: [600, 1200] }))
  await expect(view(page)).toContainText('different sizes')
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(view(page).getByText('300%')).toBeVisible()
  const boxes = view(page).getByRole('region')
  const at = () => boxes.evaluateAll((els) => els.map((e) => [Math.round(e.scrollLeft), Math.round(e.scrollTop), e.scrollWidth, e.scrollHeight]))
  await boxes.nth(0).evaluate((e) => e.scrollTo(250, 700))
  await expect.poll(async () => (await at())[1].slice(0, 2)).toEqual([250, 700])
  await boxes.nth(1).evaluate((e) => e.scrollTo(100, 2600)) // below the end of the shorter page
  await expect.poll(async () => (await at())[0].slice(0, 2)).toEqual([100, 2600])
  const [a, b] = await at()
  expect(a.slice(2)).toEqual(b.slice(2))
})

test('different size or rotation is said, and pages are not stretched', async ({ page }) => {
  await open(page, await pdf({}, {}), await pdf({ size: [500, 800] }, { rotate: 90 }))
  await expect(view(page)).toContainText('Original 8.3 × 11.1 in, Revised 6.9 × 11.1 in')
  await expect(status(page)).toHaveText('No visible differences on page 1') // same content, only narrower paper
  const shape = (name: string) => view(page).getByRole('img', { name }).locator('canvas').evaluate((c) => c.getBoundingClientRect().height / c.getBoundingClientRect().width)
  expect(await shape('Original, page 1')).toBeCloseTo(800 / 600, 2)
  expect(await shape('Revised, page 1')).toBeCloseTo(800 / 500, 2)
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(view(page)).toContainText('The page rotation differs: Original 0°, Revised 90°.')
  expect(await shape('Revised, page 2')).toBeCloseTo(600 / 800, 2)
})

test('scanned pages: from the text view to the visual view of the same page, and back', async ({ page }) => {
  await page.goto('/__dev/compare')
  await put(page, 'Original', fixture('scanned.pdf'))
  await put(page, 'Revised', fixture('scanned.pdf'))
  await page.getByRole('button', { name: /^Page 2/ }).click()
  await page.getByRole('button', { name: 'See page 2 in the visual view' }).click()
  await expect(status(page)).toHaveText('No visible differences on page 2')
  await page.getByRole('radio', { name: /^Text/ }).check()
  await expect(page.getByRole('button', { name: 'See page 2 in the visual view' })).toBeVisible()
})

test('drawing can be cancelled and tried again', async ({ page }) => {
  await open(page, await pdf({}, {}), await pdf({}, { box: true }))
  // Clicked in the same instant as the page turn, so the drawing can't have finished.
  await page.evaluate(() => {
    const button = (t: string) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === t || b.textContent === t)
    new MutationObserver((_, o) => {
      const cancel = button('Cancel')
      if (!cancel) return
      o.disconnect()
      cancel.click()
    }).observe(document.body, { childList: true, subtree: true })
    button('Next page')!.click()
  })
  await expect(view(page).getByRole('alert')).toContainText('Stopped drawing page 2.')
  await view(page).getByRole('button', { name: 'Try again' }).click()
  await expect(status(page)).toHaveText('1 changed area on page 2')
})

test('keyboard: switch views, turn pages by number', async ({ page }) => {
  await open(page, await pdf({}, {}, {}), await pdf({}, {}, { box: true }))
  await page.getByRole('radio', { name: 'Side by side' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Differences' })).toBeChecked()
  const number = page.getByRole('spinbutton', { name: 'Page number' })
  await number.fill('3')
  await number.press('Enter')
  await expect(status(page)).toHaveText('1 changed area on page 3')
})

for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 740 }]] as const) {
  test(`${name}: no WCAG A/AA violations, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, await pdf({}), await pdf({ box: true, amount: '2500' }))
    for (const mode of ['Side by side', 'Differences']) {
      await page.getByRole('radio', { name: mode }).check()
      expect(await scan(page), mode).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
      // "Fit" shows whole pages: nothing to scroll
      for (const el of await view(page).getByRole('region').all()) expect(await el.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: test.info().outputPath(`${name}-${mode[0]}.png`), fullPage: true })
    }
  })
}
