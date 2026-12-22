// Make scans searchable (Phase 5, Step 3). Most tests simulate the local service; "real service" needs it running, with Tesseract.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { addBytes, addFixtures, download, inspect, SERVICE_INFO, service } from './helpers'

const ACTION = 'Recognize text and download'

async function open(page: Page, file = 'mixed.pdf') {
  await page.goto('/ocr')
  await addFixtures(page, file)
  await expect(page.getByRole('button', { name: ACTION })).toBeEnabled()
}

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('explains limits first, shows progress, says what was read, deletes the copy', async ({ page }) => {
  const { calls, pages, steps } = await service(page, { steps: [{ state: 'running', progress: 40 }] })
  await open(page, 'scanned.pdf')
  await expect(page.getByText(/copied to the service on this computer, not to the internet/)).toBeVisible()
  await expect(page.getByText(/can contain mistakes/)).toBeVisible()
  expect(calls).toEqual([])
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByText('Reading the pages… 40%')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Some pages' })).toBeDisabled()
  steps[0] = { state: 'succeeded', message: 'Text recognized on 2 pages.' }
  expect((await dl).suggestedFilename()).toBe('scanned_searchable.pdf')
  await expect(page.getByText('Text recognized on 2 pages.').first()).toBeVisible()
  await expect.poll(() => calls).toEqual(['POST 36', 'DELETE'])
  expect(pages).toEqual([undefined])
})

test('page ranges: checked first, then sent', async ({ page }) => {
  const { pages } = await service(page)
  await open(page, 'memo-3-pages.pdf')
  await page.getByRole('radio', { name: 'Some pages' }).check()
  await expect(page.getByRole('button', { name: ACTION })).toBeDisabled()
  await page.getByLabel('Pages to read').fill('2-9')
  await expect(page.getByText(/Page 9 doesn't exist/)).toBeVisible()
  await page.getByLabel('Pages to read').fill('3, 1')
  await expect(page.getByText('Reads pages 1, 3.')).toBeVisible()
  await download(page, ACTION)
  expect(pages).toEqual(['1,3'])
})

test('says when text recognition is not installed; failures show the reason', async ({ page }) => {
  const s = await service(page, { info: { ...SERVICE_INFO, kinds: ['compress', 'shrink'] } })
  await page.goto('/ocr')
  await expect(page.getByRole('alert')).toContainText('isn’t set up on this computer')
  s.info = SERVICE_INFO
  s.steps = [{ state: 'failed', message: 'The chosen pages already have text you can search, so there is nothing to do.' }]
  await page.getByRole('button', { name: 'Check again' }).click()
  await addFixtures(page, 'memo-3-pages.pdf')
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByRole('alert')).toContainText('nothing to do')
})

test('signed PDFs warn; keyboard only; accessible; phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await service(page)
  await open(page, 'signed.pdf')
  await expect(page.getByText(/digital signature will no longer verify/)).toBeVisible()
  await page.getByRole('radio', { name: 'All pages' }).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Tab')
  await page.keyboard.type('1')
  await page.getByRole('button', { name: ACTION }).focus()
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  await dl
  expect(await scan(page)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
})

test('real service: a scan becomes searchable, then nothing is left on it', async ({ page, request }) => {
  const info = await request.get('/api/v1/info/').then((r) => (r.ok() ? r.json() : null), () => null)
  test.skip(!info?.kinds.includes('ocr'), 'the local service or Tesseract is not available')
  test.setTimeout(90_000)
  await page.goto('/ocr')
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 1240, height: 1754 })
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = '#222'
    g.font = '40px serif'
    g.fillText('Memorandum for Maria Peña of Parañaque City', 120, 200)
    return c.toDataURL('image/png')
  })
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(png)
  for (let i = 0; i < 2; i++) doc.addPage([595, 842]).drawImage(image, { width: 595, height: 842 })
  await addBytes(page, 'Memo ñ ₱.pdf', await doc.save())
  const out = await download(page, ACTION)
  expect(out.name).toBe('Memo ñ ₱_searchable.pdf')
  const pages = await inspect(out.bytes)
  expect(pages).toHaveLength(2)
  for (const p of pages) for (const word of ['Memorandum', 'Peña', 'Parañaque']) expect(p.text).toContain(word)
  await expect(page.getByText('Text recognized on 2 pages.').first()).toBeVisible()
  const jobs = () => page.evaluate(async () => (await (await fetch('/api/v1/jobs/')).json()).map((j: { state: string; input_name: string }) => [j.state, j.input_name]))
  await expect.poll(jobs).toEqual([['expired', '']])
})
