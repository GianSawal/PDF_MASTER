// Page numbers, headers and footers (Phase 3, Step 4). Released at /page-numbers.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { addBytes, addFixtures, download, expectNoUploads, fixture, inspect, watchNetwork } from './helpers'

const ACTION = 'Add to PDF and download'
const shown = (page: Page, n: number) => expect(page.locator(`[data-drawn="${n}"] canvas`)).toBeAttached({ timeout: 20_000 })
const slot = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })

async function open(page: Page, file = 'memo-3-pages.pdf') {
  await page.goto('/page-numbers')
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

test('default: "Page n of total" on every page, original text kept, nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page)
  const out = await download(page, ACTION)
  expect(out.name).toBe('memo-3-pages_numbered.pdf')
  const before = await inspect(new Uint8Array(fixture('memo-3-pages.pdf')))
  ;(await inspect(out.bytes)).forEach((p, i) => {
    expect(p.text).toContain(`Page ${i + 1} of 3`)
    expect(p.text).toContain(before[i].text)
  })
  expectNoUploads(net)
})

test('range and start number: skips the cover, total still counts the whole file', async ({ page }) => {
  await open(page, 'mixed.pdf')
  await page.getByRole('radio', { name: 'Some pages' }).check()
  await page.getByLabel('Pages to number').fill('2-3, 6')
  await page.getByLabel('Start numbering at').fill('10')
  await expect(page.getByText('Page 2 shows number 10; page 6 shows 14.')).toBeVisible()
  await expect(page.getByText('Page 1 gets no header or footer.')).toBeVisible()
  const text = (await inspect((await download(page, ACTION)).bytes)).map((p) => /Page \d+ of \d+/.exec(p.text)?.[0])
  expect(text).toEqual([undefined, 'Page 10 of 6', 'Page 11 of 6', undefined, undefined, 'Page 14 of 6'])
  await page.getByLabel('Start numbering at').fill('')
  await expect(page.getByRole('button', { name: ACTION })).toBeDisabled()
})

test('headers, insert buttons, serif font, warnings', async ({ page }) => {
  await open(page)
  await slot(page, 'Footer centre').fill('')
  await expect(page.getByText('Fill in at least one header or footer.')).toBeVisible()
  await slot(page, 'Header right').fill('Annex A - ')
  await page.getByRole('button', { name: 'Page number', exact: true }).click()
  await expect(slot(page, 'Header right')).toHaveValue('Annex A - {n}')
  await expect(slot(page, 'Header right')).toBeFocused()
  await page.getByRole('radio', { name: /Serif/ }).check()
  await page.getByLabel('Font size').selectOption('12')
  const out = await download(page, ACTION)
  expect((await inspect(out.bytes))[1].text).toContain('Annex A - 2')
  expect(new TextDecoder('latin1').decode(out.bytes).length).toBeLessThan(200_000) // subset, not the whole 500 KB font

  await slot(page, 'Header centre').fill('Department of Labor and Employment, Regional Office, Records Section')
  await slot(page, 'Header right').fill('Department of Labor and Employment')
  await expect(page.getByText(/run into each other on pages 1-3/)).toBeVisible()
  await slot(page, 'Header right').fill('漢')
  await expect(page.getByRole('alert')).toContainText('漢')
  await expect(page.getByRole('button', { name: ACTION })).toBeDisabled()
})

type Frac = { l: number; t: number; r: number; b: number }

test('preview = export on every page rotation and crop, upright', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 1100 })
  await open(page, 'marks-pages.pdf')
  await slot(page, 'Footer centre').fill('')
  await slot(page, 'Header left').fill('Header text')
  await slot(page, 'Footer right').fill('{n}/{total}')
  await page.getByLabel('Font size').selectOption('16')

  const want: { boxes: Frac[]; w: number; h: number }[] = []
  for (let n = 1; n <= 9; n++) {
    await goTo(page, n)
    await expect(page.locator('[data-overlay-mark]')).toHaveCount(2)
    want.push(
      await page.evaluate((n) => {
        // Keep the original page's pixels, to find what the export added.
        const c = document.querySelector('[data-drawn] canvas') as HTMLCanvasElement
        const store = ((window as unknown as { before?: Record<number, ImageData> }).before ??= {})
        store[n] = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
        const p = c.getBoundingClientRect()
        const boxes = [...document.querySelectorAll('[data-overlay-mark]')].map((m) => {
          const r = m.querySelector('[data-text-line]')!.getBoundingClientRect()
          return { l: (r.left - p.left) / p.width, t: (r.top - p.top) / p.height, r: (r.right - p.left) / p.width, b: (r.bottom - p.top) / p.height }
        })
        return { boxes, w: p.width, h: p.height }
      }, n),
    )
  }

  const { bytes } = await download(page, ACTION)
  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await addBytes(page, 'exported.pdf', bytes)
  await shown(page, 1)
  for (let n = 1; n <= 9; n++) {
    await goTo(page, n)
    const got = await page.evaluate((n) => {
      const c = document.querySelector('[data-drawn] canvas') as HTMLCanvasElement
      const before = (window as unknown as { before: Record<number, ImageData> }).before[n]
      const after = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
      if (before.width !== after.width || before.height !== after.height) throw new Error('canvas size changed')
      const box = () => ({ l: Infinity, t: Infinity, r: -Infinity, b: -Infinity })
      const halves = [box(), box()] // header (top half), footer (bottom half)
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          const k = (y * c.width + x) * 4
          if (Math.abs(before.data[k + 1] - after.data[k + 1]) < 60) continue
          const b = halves[y < c.height / 2 ? 0 : 1]
          ;[b.l, b.t, b.r, b.b] = [Math.min(b.l, x), Math.min(b.t, y), Math.max(b.r, x + 1), Math.max(b.b, y + 1)]
        }
      return halves.map((b) => ({ l: b.l / c.width, t: b.t / c.height, r: b.r / c.width, b: b.b / c.height }))
    }, n)
    const { boxes, w, h } = want[n - 1]
    for (const i of [0, 1])
      for (const k of ['l', 't', 'r', 'b'] as const)
        expect(Math.abs(got[i][k] - boxes[i][k]) * (k === 'l' || k === 'r' ? w : h), `page ${n} ${i ? 'footer' : 'header'} ${k}`).toBeLessThan(2.5)
  }
})

test('no WCAG A/AA violations; phone screen has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await open(page)
  await page.getByRole('radio', { name: 'Some pages' }).check()
  await page.getByLabel('Pages to number').fill('2')
  await slot(page, 'Header left').fill('A long header that meets the next one, for the warning')
  await slot(page, 'Header centre').fill('Another long header that meets the first')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
