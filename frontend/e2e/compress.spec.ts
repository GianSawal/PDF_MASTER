// Compress PDF (Phase 5, Step 2). Unreleased: /__dev/compress.
// Most tests simulate the local service; "real service" runs only when backend/ is running on port 8000.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { addBytes, addFixtures, download, fixture, inspect, previewToolsAvailable } from './helpers'

test.skip(!previewToolsAvailable, 'unreleased tool')

const ACTION = 'Compress and download'
const INFO = { kinds: ['compress', 'shrink'], max_file_bytes: 200 * 1024 * 1024, retention_hours: 24, worker: true }
const memo = fixture('memo-3-pages.pdf')

type Step = { state: string; message?: string }
/** A pretend service. `steps`: answers to successive status requests; the last one repeats. Returns the calls made. */
async function service(page: Page, { info = INFO as object | null, steps = [{ state: 'succeeded' }] as Step[], size = 100_000, refuse = '' } = {}) {
  const calls: string[] = []
  const state = { info, steps, calls }
  const job = (s: Step) => ({ id: 'a1', message: '', input_size: size, output_size: memo.length, ...s })
  await page.route('**/api/v1/**', async (route) => {
    const r = route.request()
    const path = new URL(r.url()).pathname.replace('/api/v1/', '')
    if (path === 'info/') return state.info ? route.fulfill({ json: state.info }) : route.fulfill({ status: 500, body: 'proxy error' })
    if (r.method() === 'POST') {
      calls.push(`POST ${r.headers()['idempotency-key']?.length}`)
      return refuse ? route.fulfill({ status: 413, json: { error: { code: 'x', message: refuse } } }) : route.fulfill({ status: 201, json: job({ state: 'queued' }) })
    }
    if (r.method() === 'DELETE') {
      calls.push('DELETE')
      return route.fulfill({ json: job({ state: 'expired' }) })
    }
    if (path.endsWith('download/')) return route.fulfill({ body: memo, contentType: 'application/pdf' })
    return route.fulfill({ json: job(state.steps.length > 1 ? state.steps.shift()! : state.steps[0]) })
  })
  return state
}

async function open(page: Page, file = 'memo-3-pages.pdf') {
  await page.goto('/__dev/compress')
  await addFixtures(page, file)
  await expect(page.getByRole('button', { name: ACTION })).toBeEnabled()
}

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('says where the file goes, sends nothing before the click, shows sizes, deletes the copy', async ({ page }) => {
  const { calls } = await service(page, { steps: [{ state: 'queued' }, { state: 'running' }, { state: 'succeeded' }] })
  await open(page)
  await expect(page.getByText(/copied to the service on this computer, not to the internet.*24 hours/)).toBeVisible()
  expect(calls).toEqual([])
  const out = await download(page, ACTION)
  expect(out.name).toBe('memo-3-pages_compressed.pdf')
  expect(await inspect(out.bytes)).toHaveLength(3)
  await expect(page.getByText(/98 KB → \d+ KB \(9\d% smaller\)/).first()).toBeVisible()
  await expect.poll(() => calls).toEqual(['POST 36', 'DELETE'])
})

test('service off, worker off, then on', async ({ page }) => {
  const s = await service(page, { info: null })
  await page.goto('/__dev/compress')
  await expect(page.getByRole('alert')).toContainText('isn’t running')
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  expect(await scan(page)).toEqual([])
  s.info = { ...INFO, worker: false }
  await page.getByRole('button', { name: 'Check again' }).click()
  await expect(page.getByRole('alert')).toContainText('its worker is not')
  s.info = INFO
  await page.getByRole('button', { name: 'Check again' }).click()
  await expect(page.getByRole('button', { name: 'Choose a PDF file' })).toBeVisible()
})

test('worker stops while the job waits: says so instead of waiting forever, and the job is removed', async ({ page }) => {
  const s = await service(page, { steps: [{ state: 'queued' }] })
  await open(page)
  s.info = { ...INFO, worker: false }
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByRole('alert')).toContainText('its worker is not', { timeout: 15_000 })
  await expect.poll(() => s.calls).toContain('DELETE')
})

test('refused uploads and failed jobs show the reason, and can be tried again', async ({ page }) => {
  await service(page, { refuse: 'You already have 5 jobs in progress.' })
  await open(page)
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByRole('alert')).toContainText('You already have 5 jobs')
  await page.unrouteAll()
  const s = await service(page, { steps: [{ state: 'failed', message: 'This file took too long to process.' }] })
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByRole('alert')).toContainText('took too long')
  s.steps = [{ state: 'succeeded' }]
  await download(page, ACTION)
})

test('cancel stops the job on the service; so does leaving the tool', async ({ page }) => {
  const { calls } = await service(page, { steps: [{ state: 'running' }] })
  await open(page)
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByText(/^Compressing…/)).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Smaller file' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: ACTION })).toBeEnabled()
  await expect.poll(() => calls.filter((c) => c === 'DELETE').length).toBeGreaterThan(0)

  calls.length = 0
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByText(/^Compressing…/)).toBeVisible()
  await page.getByRole('link', { name: 'All tools' }).click()
  await expect.poll(() => calls).toContain('DELETE')
})

test('signed PDFs warn; keyboard only; accessible; phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await service(page)
  await open(page, 'signed.pdf')
  await expect(page.getByText(/digital signature will no longer verify/)).toBeVisible()
  await page.getByRole('radio', { name: 'Keep quality' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText(/fine detail can be lost/)).toBeVisible()
  await page.getByRole('button', { name: ACTION }).focus()
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  await dl
  expect(await scan(page)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
})

test('real service: both options, then nothing is left on it', async ({ page, request }) => {
  const up = await request.get('/api/v1/info/').then((r) => r.ok(), () => false)
  test.skip(!up, 'backend/ is not running')
  test.setTimeout(90_000)
  // The page's picture is noise, like scanner grain
  const doc = await PDFDocument.load(fixture('scanned.pdf'))
  await page.goto('/__dev/compress')
  await addBytes(page, 'Memo ñ ₱.pdf', await doc.save())
  for (const kind of ['Keep quality', 'Smaller file']) {
    await page.getByRole('radio', { name: kind }).check()
    const dl = page.waitForEvent('download', { timeout: 40_000 })
    await page.getByRole('button', { name: ACTION }).click()
    expect((await dl).suggestedFilename()).toBe('Memo ñ ₱_compressed.pdf')
    await expect(page.getByText(/% smaller|already as small/).first()).toBeVisible()
  }
  const jobs = () => page.evaluate(async () => (await (await fetch('/api/v1/jobs/')).json()).map((j: { state: string; input_name: string }) => [j.state, j.input_name]))
  await expect.poll(jobs).toEqual([['expired', ''], ['expired', '']])
})
