// Add watermark (Phase 3, Step 3). Released at /watermark.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { addBytes, addFixtures, download, expectNoUploads, fixture, inspect, watchNetwork } from './helpers'

const ACTION = 'Add watermark and download'
const mark = (page: Page) => page.locator('[data-overlay-mark]')
const shown = (page: Page, n: number) => expect(page.locator(`[data-drawn="${n}"] canvas`)).toBeAttached({ timeout: 20_000 })

async function open(page: Page, file = 'memo-3-pages.pdf') {
  await page.goto('/watermark')
  // Only the PDF picker is on the page until a file is open.
  await addFixtures(page, file)
  await shown(page, 1)
  await expect(page.getByRole('button', { name: ACTION })).toBeEnabled()
}

async function goTo(page: Page, n: number) {
  const box = page.getByRole('spinbutton', { name: 'Page number' })
  await box.fill(String(n))
  await box.press('Enter')
  await shown(page, n)
}

test('default: CONFIDENTIAL as real text on every page, original text kept, nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page)
  await expect(mark(page)).toBeVisible()
  const out = await download(page, ACTION)
  expect(out.name).toBe('memo-3-pages_watermarked.pdf')
  const before = await inspect(new Uint8Array(fixture('memo-3-pages.pdf')))
  const after = await inspect(out.bytes)
  expect(after).toHaveLength(3)
  after.forEach((p, i) => {
    expect(p.text).toContain('CONFIDENTIAL')
    expect(p.text).toContain(before[i].text)
    expect(p.box).toBe(before[i].box)
  })
  expectNoUploads(net)
})

test('page ranges: only those pages are marked, in preview and export', async ({ page }) => {
  await open(page)
  await page.getByRole('radio', { name: 'DRAFT' }).check()
  await page.getByRole('radio', { name: 'Some pages' }).check()
  await expect(page.getByRole('button', { name: ACTION })).toBeDisabled()
  await page.getByLabel('Pages to watermark').fill('7')
  await expect(page.locator('#watermark-pages-hint')).toContainText("Page 7 doesn't exist")
  await page.getByLabel('Pages to watermark').fill('2-3')
  await expect(page.getByText('Page 1 gets no watermark.')).toBeVisible()
  await expect(mark(page)).toHaveCount(0)
  await goTo(page, 2)
  await expect(mark(page)).toHaveCount(1)
  const pages = await inspect((await download(page, ACTION)).bytes)
  expect(pages.map((p) => p.text.includes('DRAFT'))).toEqual([false, true, true])
})

test('custom text: empty and unsupported characters block export', async ({ page }) => {
  await open(page)
  await page.getByRole('radio', { name: 'Custom text' }).check()
  await expect(page.getByText('Type the watermark text first.')).toBeVisible()
  await page.getByLabel('Watermark text').fill('For DOLE 漢')
  await expect(page.getByRole('alert')).toContainText('漢')
  await expect(page.getByRole('button', { name: ACTION })).toBeDisabled()
  await page.getByLabel('Watermark text').fill('Para sa Niño')
  expect((await inspect((await download(page, ACTION)).bytes))[0].text).toContain('Para sa Niño')
})

test('logo: refuses non-images, upright by default', async ({ page }) => {
  await open(page)
  await page.getByRole('radio', { name: 'Logo image' }).check()
  await expect(page.getByText('Choose a logo image first.')).toBeVisible()
  await page.getByTestId('logo-upload').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: fixture('not-a-pdf.pdf') })
  await expect(page.getByRole('alert')).toContainText("isn't a PNG or JPG")
  await expect(page.getByLabel('Angle')).toHaveValue('0')
})

type Ink = { l: number; t: number; r: number; b: number; redX: number; redY: number; px: number }

/** Coloured ink on the canvas, as fractions of the page: bounds of all of it, and the centre of the red part. */
const ink = (page: Page): Promise<Ink> =>
  page.evaluate(() => {
    const c = document.querySelector('[data-drawn] canvas') as HTMLCanvasElement
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const o = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }
    let [sx, sy, n] = [0, 0, 0]
    // 0 none, 1 red, 2 blue
    const colour = (k: number) => (d[k] > 150 && d[k + 1] < 110 && d[k + 2] < 110 ? 1 : d[k + 2] > 120 && d[k] < 110 && d[k + 2] - d[k] > 60 ? 2 : 0)
    for (let y = 0; y < c.height; y++)
      for (let x = 1; x < c.width - 1; x++) {
        const k = (y * c.width + x) * 4
        const v = colour(k)
        // Needs a same-coloured neighbour: black text has 1-pixel coloured fringes.
        if (!v || (colour(k - 4) !== v && colour(k + 4) !== v)) continue
        ;[o.l, o.t, o.r, o.b] = [Math.min(o.l, x), Math.min(o.t, y), Math.max(o.r, x + 1), Math.max(o.b, y + 1)]
        if (v === 1) [sx, sy, n] = [sx + x + 0.5, sy + y + 0.5, n + 1]
      }
    return { l: o.l / c.width, t: o.t / c.height, r: o.r / c.width, b: o.b / c.height, redX: sx / n / c.width, redY: sy / n / c.height, px: c.width }
  })

test('preview = export on every page rotation and crop, turned the same way', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 1100 })
  await open(page, 'marks-pages.pdf')
  await page.getByRole('radio', { name: 'Logo image' }).check()
  await page.getByTestId('logo-upload').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: fixture('signature.png') })
  await page.getByLabel('Opacity').fill('100')
  await page.getByLabel('Size').fill('50')
  await page.getByLabel('Angle').fill('30')
  await page.getByRole('radio', { name: 'Top left' }).check()

  const want: (Omit<Ink, 'px'> & { w: number; h: number })[] = []
  for (let n = 1; n <= 9; n++) {
    await goTo(page, n)
    await expect(mark(page)).toHaveCount(1)
    want.push(
      await mark(page).evaluate((el: HTMLElement) => {
        const p = el.parentElement!.getBoundingClientRect()
        const r = el.getBoundingClientRect() // bounds of the turned box
        // The logo's red block is its top-left 20% × 30%; its centre, turned 30° counter-clockwise on screen.
        const [dx, dy] = [-0.4 * el.offsetWidth, -0.35 * el.offsetHeight]
        const a = -Math.PI / 6
        const [cx, cy] = [(r.left + r.right) / 2 - p.left, (r.top + r.bottom) / 2 - p.top]
        return {
          l: (r.left - p.left) / p.width, t: (r.top - p.top) / p.height, r: (r.right - p.left) / p.width, b: (r.bottom - p.top) / p.height,
          redX: (cx + dx * Math.cos(a) - dy * Math.sin(a)) / p.width, redY: (cy + dx * Math.sin(a) + dy * Math.cos(a)) / p.height,
          w: p.width, h: p.height,
        }
      }),
    )
  }

  const { bytes } = await download(page, ACTION)
  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await addBytes(page, 'exported.pdf', bytes)
  await shown(page, 1)
  for (let n = 1; n <= 9; n++) {
    await goTo(page, n)
    const [got, exp] = [await ink(page), want[n - 1]]
    for (const k of ['l', 'r', 'redX'] as const) expect(Math.abs(got[k] - exp[k]) * exp.w, `page ${n} ${k}`).toBeLessThan(3)
    for (const k of ['t', 'b', 'redY'] as const) expect(Math.abs(got[k] - exp[k]) * exp.h, `page ${n} ${k}`).toBeLessThan(3)
  }
})

test('no WCAG A/AA violations; phone screen has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await open(page, 'signed.pdf')
  await expect(page.getByText(/digital signature will no longer verify/)).toBeVisible()
  await page.getByRole('radio', { name: 'Custom text' }).check()
  await page.getByRole('radio', { name: 'Some pages' }).check()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
