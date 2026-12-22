// Edit text. Tests marked "real service" need it running; MySQL isn't needed.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { addFixtures, download, inspect, SERVICE_INFO } from './helpers'

const SAVE = 'Download edited PDF'
const line = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const count = (page: Page, n: number) => expect(page.getByRole('heading', { name: `Changes (${n})` })).toBeVisible()
const ready = (page: Page) => expect(page.getByRole('button', { name: SAVE })).toBeEnabled({ timeout: 15_000 })

async function change(page: Page, old: string, text: string) {
  await line(page, `Edit: ${old}`).click()
  await expect(page.getByLabel('Line of text')).toBeFocused()
  await page.getByLabel('Line of text').fill(text)
  await page.keyboard.press('Enter')
}

/** The service has listed the lines, and the page is drawn. */
async function open(page: Page, name: string) {
  await addFixtures(page, name)
  await expect(page.locator('[data-drawn="1"] canvas')).toBeVisible({ timeout: 20_000 })
}

/** `x`, `y`: the spot, as a share of the page. */
async function addNew(page: Page, x: number, y: number, text: string) {
  await page.getByRole('button', { name: 'Add new text' }).click()
  const cover = page.getByRole('button', { name: /^Choose where/ })
  const b = (await cover.boundingBox())!
  await cover.click({ position: { x: b.width * x, y: b.height * y } })
  await expect(page.getByLabel('New text', { exact: true })).toBeFocused()
  await page.getByLabel('New text', { exact: true }).fill(text)
  await page.keyboard.press('Enter')
}

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test.describe('real service', () => {
  test.slow() // each change is made by the real service
  test.beforeEach(async ({ page, request }) => {
    const info = await request.get('/api/v1/info/').then((r) => (r.ok() ? r.json() : null), () => null)
    test.skip(!info?.kinds.includes('edit-text'), 'the local service is not running')
    await page.goto('/edit-text')
  })

  test('change, delete, undo, redo, put back, download', async ({ page }) => {
    await open(page, 'form.pdf')
    await expect(page.getByRole('button', { name: SAVE })).toBeDisabled()
    await change(page, 'Remarks', 'Comments ₱ ñ')
    await count(page, 1)
    await expect(line(page, 'Edit: Comments ₱ ñ')).toBeFocused()
    await line(page, 'Edit: Region').click()
    await page.getByRole('button', { name: 'Delete line' }).click()
    await count(page, 2)
    await page.getByRole('button', { name: 'Undo' }).click()
    await count(page, 1)
    await page.getByRole('button', { name: 'Redo' }).click()
    await count(page, 2)
    await change(page, 'I agree', 'Something else')
    await page.getByRole('listitem').filter({ hasText: 'Something else' }).getByRole('button', { name: 'Put back' }).click()
    await count(page, 2)
    await ready(page)
    const file = await download(page, SAVE)
    expect(file.name).toBe('form_edited.pdf')
    const [first, second] = await inspect(file.bytes)
    expect(first.text).toContain('Comments ₱ ñ')
    expect(first.text).toContain('I agree')
    expect(first.text).not.toMatch(/Remarks|Region\b(?! Office)/)
    expect(second.text).toContain('Page 2')
  })

  test('the page shows the change, exactly where the old words were', async ({ page }) => {
    await open(page, 'memo-3-pages.pdf')
    const canvas = page.locator('[data-drawn="1"] canvas')
    await expect(canvas).toBeVisible()
    // Dark pixels inside and outside the line's box
    const ink = () =>
      canvas.evaluate((el: HTMLCanvasElement) => {
        const b = document.querySelector('[id^=line-]')!.getBoundingClientRect()
        const c = el.getBoundingClientRect()
        const k = el.width / c.width
        const { data, width } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
        let [inside, outside] = [0, 0]
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 128 || !data[i + 3]) continue
          const [x, y] = [((i / 4) % width) / k + c.left, Math.floor(i / 4 / width) / k + c.top]
          if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) inside++
          else outside++
        }
        return [inside, outside]
      })
    const [before] = await ink()
    expect(before).toBeGreaterThan(50)
    await line(page, /^Edit: MEMORANDUM/).click()
    await page.getByLabel('Line of text').fill('MEMO 7')
    await page.keyboard.press('Enter')
    await ready(page)
    await expect.poll(async () => (await ink())[0]).toBeLessThan(before / 2)
    const [inside, outside] = await ink()
    expect(inside).toBeGreaterThan(10)
    expect(outside).toBe(0)
  })

  test('too long: warns, and can make the letters smaller', async ({ page }) => {
    await open(page, 'form.pdf')
    await change(page, 'Remarks', 'Remarks that are much longer than their space')
    await expect(page.getByText(/too long for its space/)).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'make the letters smaller' }).click()
    await expect(page.getByText(/Letters made smaller: \d+%|Still too long at half size/).first()).toBeVisible({ timeout: 15_000 })
  })

  test('rotated pages: the boxes sit on the text', async ({ page }) => {
    await open(page, 'marks-pages.pdf')
    for (const n of [1, 2, 3, 4]) {
      const drawn = page.locator(`[data-drawn="${n}"] canvas`)
      await expect(drawn).toBeVisible()
      const off = await drawn.evaluate((el: HTMLCanvasElement) => {
        const b = document.querySelector('[id^=line-]')!.getBoundingClientRect()
        const c = el.getBoundingClientRect()
        const k = el.width / c.width
        const at = (a: number, z: number) => Math.round((a - z) * k)
        const { data } = el.getContext('2d')!.getImageData(at(b.left, c.left), at(b.top, c.top), Math.round(b.width * k), Math.round(b.height * k))
        let dark = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 3]) dark++
        return dark
      })
      expect(off, `page ${n}`).toBeGreaterThan(20)
      await page.getByRole('button', { name: 'Next page' }).click()
    }
  })

  test('new text: on a scan, in the style of its neighbours, moved, edited, removed', async ({ page }) => {
    await open(page, 'scanned.pdf')
    await expect(page.getByText(/No text on this page can be edited, but you can add/)).toBeVisible()
    await addNew(page, 0.2, 0.3, 'Approved ₱5')
    const box = page.getByRole('button', { name: /^New text: Approved/ })
    await expect(box).toBeFocused()
    await ready(page)
    const spot = async () => (await box.boundingBox())!
    const a = await spot()
    const sheet = (await page.locator('[data-drawn="1"]').boundingBox())!
    expect((a.x - sheet.x) / sheet.width).toBeCloseTo(0.2, 1)
    expect((a.y + a.height / 2 - sheet.y) / sheet.height).toBeCloseTo(0.3, 1)

    await page.keyboard.press('Shift+ArrowRight')
    await expect.poll(async () => (await spot()).x).toBeGreaterThan(a.x + 3)
    await ready(page)
    const b = await spot()
    await page.mouse.move(b.x + 5, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 35, b.y + 60, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await spot()).x - b.x)).toBe(30)
    await expect(page.getByRole('form', { name: 'Text to add' })).toHaveCount(0) // a drag isn't a click

    await box.click()
    await page.getByLabel('New text', { exact: true }).fill('Checked')
    await page.getByLabel('Bold').check()
    await page.getByRole('button', { name: 'Apply' }).click()
    await ready(page)
    const file = await download(page, SAVE)
    expect((await inspect(file.bytes))[0].text).toBe('Checked')
    await page.getByRole('button', { name: 'Remove' }).click()
    await count(page, 0)
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Undo' }).click()
    await expect(box).toBeVisible()
  })

  test('new text looks like the nearest line, sits upright where it was put on rotated pages, and warns at the edge', async ({ page }) => {
    await open(page, 'marks-pages.pdf')
    for (const n of [1, 2, 3, 4]) {
      await expect(page.locator(`[data-drawn="${n}"] canvas`)).toBeVisible()
      await addNew(page, 0.4, 0.6, `Here ${n}`)
      await ready(page)
      const dark = () =>
        page.locator(`[data-drawn="${n}"] canvas`).evaluate((el: HTMLCanvasElement) => {
          const b = document.querySelector('[id^=new-]')!.getBoundingClientRect()
          const c = el.getBoundingClientRect()
          const k = el.width / c.width
          const { data } = el.getContext('2d')!.getImageData((b.left - c.left) * k, (b.top - c.top) * k, b.width * k, b.height * k)
          let sum = 0
          for (let i = 0; i < data.length; i += 4) if (data[i] < 150 && data[i + 3]) sum++
          return sum
        })
      await expect.poll(dark, { message: `page ${n}` }).toBeGreaterThan(20)
      await page.getByRole('button', { name: 'Next page' }).click()
    }
    await expect(page.locator('[data-drawn="5"] canvas')).toBeVisible()
    await addNew(page, 0.9, 0.5, 'This runs off the page')
    await expect(page.getByText(/Runs off the page/)).toBeVisible({ timeout: 15_000 })
  })

  test('new text with the keyboard only; accessible; phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 })
    await open(page, 'memo-3-pages.pdf')
    await page.getByRole('button', { name: 'Add new text' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: /^Choose where/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('New text', { exact: true })).toBeFocused()
    await expect(page.getByLabel('Font')).toHaveValue('times')
    expect(await scan(page)).toEqual([])
    await page.keyboard.type('Typed')
    await page.screenshot({ path: test.info().outputPath('new-phone.png'), fullPage: true })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: /^New text: Typed/ })).toBeFocused()
    await ready(page)
    expect(await scan(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await count(page, 1)
  })

  test('signed PDFs warn; keyboard only; accessible; phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 })
    await open(page, 'signed.pdf')
    await expect(page.getByText(/signature will no longer verify/)).toBeVisible()
    await line(page, /^Edit: Synthetic/).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('Line of text')).toBeFocused()
    expect(await scan(page)).toEqual([])
    await page.keyboard.press('Escape')
    await expect(line(page, /^Edit: Synthetic/)).toBeFocused()
    await page.keyboard.press('Enter')
    await page.getByLabel('Line of text').fill('A short line')
    await page.keyboard.press('Enter')
    await ready(page)
    expect(await scan(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
  })

  test('desktop picture', async ({ page }) => {
    await open(page, 'form.pdf')
    await change(page, 'Remarks', 'Remarks that are much longer than their space')
    await ready(page)
    await addNew(page, 0.1, 0.75, 'Received by the records office')
    await page.getByRole('button', { name: /^New text: Received/ }).click()
    await page.screenshot({ path: test.info().outputPath('desktop.png'), fullPage: true })
  })
})

test('a refused change keeps your work and blocks the download; the service being off is explained', async ({ page }) => {
  let refuse = true
  await page.route('**/api/v1/**', (route) => {
    if (route.request().url().endsWith('info/')) return route.fulfill({ json: { ...SERVICE_INFO, worker: false } })
    if (!route.request().postDataBuffer()?.includes('name="changes"')) return route.fulfill({ json: { pages: [{ lines: [{ id: 0, text: 'One', box: [70, 700, 200, 715], align: 'left', style: { size: 12, family: 'arial', bold: false, color: '#000000' } }], left_out: true }, { lines: [], left_out: false }, { lines: [], left_out: false }] } })
    return refuse ? route.fulfill({ status: 422, json: { error: { code: 'refused', message: 'This line can’t be changed safely.' } } }) : route.abort()
  })
  await page.goto('/edit-text')
  await addFixtures(page, 'memo-3-pages.pdf')
  await expect(page.getByText(/Some text on this page can’t be edited/)).toBeVisible()
  await change(page, 'One', 'Two')
  await expect(page.getByRole('alert')).toContainText('can’t be changed safely')
  await expect(page.getByRole('button', { name: SAVE })).toBeDisabled()
  await count(page, 1)
  refuse = false
  await page.getByRole('button', { name: 'Edit again' }).click()
  await page.getByLabel('Line of text').fill('Three')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('stopped answering')
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
