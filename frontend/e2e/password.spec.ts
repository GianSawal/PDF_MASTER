// Protect and Unlock (Phase 6). Tests marked "real service" need it running; MySQL isn't needed.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { addBytes, addFixtures, download, fixture, inspect, SERVICE_INFO } from './helpers'

const ADD = 'Add password and download'
const REMOVE = 'Remove password and download'
const KEY = 'Peña likes 3 mangoes'

/** A pretend service without MySQL or a worker. Returns the uploads it got. */
async function service(page: Page, refuse = '') {
  const got: string[] = []
  await page.route('**/api/v1/**', (route) => {
    if (route.request().url().endsWith('info/')) return route.fulfill({ json: { ...SERVICE_INFO, worker: false } })
    got.push(route.request().postDataBuffer()?.toString('utf8') ?? '')
    return refuse ? route.fulfill({ status: 422, json: { error: { code: 'refused', message: refuse } } }) : route.fulfill({ body: fixture('memo-3-pages.pdf'), contentType: 'application/pdf' })
  })
  return got
}

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('protect: checks the password, warns about forgetting it, sends nothing early', async ({ page }) => {
  const got = await service(page)
  await page.goto('/protect')
  await addFixtures(page, 'memo-3-pages.pdf')
  const [first, second, go] = [page.getByLabel('Password', { exact: true }), page.getByLabel('Password again'), page.getByRole('button', { name: ADD })]
  await expect(page.getByText('Nobody can recover a forgotten password.')).toBeVisible()
  await expect(go).toBeDisabled()
  await first.fill('short')
  await expect(page.getByText('Use at least 8 characters.')).toBeVisible()
  await first.fill(KEY)
  await second.fill('something else')
  await expect(page.getByText('The two passwords are different.')).toBeVisible()
  await expect(go).toBeDisabled()
  await second.fill(KEY)
  await expect(first).toHaveAttribute('type', 'password')
  await page.getByLabel('Show password').check()
  await expect(first).toHaveAttribute('type', 'text')
  expect(got).toEqual([])
  expect((await download(page, ADD)).name).toBe('memo-3-pages_protected.pdf')
  expect(got).toHaveLength(1)
  expect(page.url()).not.toContain('Pe')
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('mangoes')
})

test('an older copy of the service is still running: says to restart it', async ({ page }) => {
  await page.route('**/api/v1/info/', (route) => route.fulfill({ json: { ...SERVICE_INFO, kinds: ['compress'] } }))
  await page.goto('/protect')
  await expect(page.getByRole('alert')).toContainText('Close its window and start it again')
})

test('unlock: a wrong password shows the reason and can be corrected', async ({ page }) => {
  await service(page, "That password isn't right. Check capital letters and try again.")
  await page.goto('/unlock')
  await addFixtures(page, 'encrypted-password.pdf')
  await expect(page.getByRole('button', { name: REMOVE })).toBeDisabled()
  await page.getByLabel('The PDF’s password').fill('wrong')
  await page.getByRole('button', { name: REMOVE }).click()
  await expect(page.getByRole('alert')).toContainText("isn't right", { timeout: 15_000 })
  await page.unrouteAll()
  await service(page)
  await page.getByLabel('The PDF’s password').fill('secret')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await download(page, REMOVE)).name).toBe('encrypted-password_unlocked.pdf')
})

for (const slug of ['protect', 'unlock']) {
  test(`${slug}: keyboard only; accessible; phone`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 })
    await service(page)
    await page.goto(`/${slug}`)
    await addFixtures(page, 'signed.pdf')
    await page.getByLabel(/password$/i).first().focus()
    await page.keyboard.type(KEY)
    if (slug === 'protect') {
      await page.keyboard.press('Tab')
      await page.keyboard.type(KEY)
    }
    expect(await scan(page)).toEqual([])
    await page.getByRole('button', { name: /password and download/ }).focus()
    const dl = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    await dl
    expect(await scan(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
  })
}

test('real service: protect, see it is locked, unlock it again', async ({ page, request }) => {
  const info = await request.get('/api/v1/info/').then((r) => (r.ok() ? r.json() : null), () => null)
  test.skip(!info?.kinds.includes('protect'), 'the local service is not running')
  test.slow() // three pages and three real password changes
  await page.goto('/protect')
  await addFixtures(page, 'memo-3-pages.pdf')
  await page.getByLabel('Password', { exact: true }).fill(KEY)
  await page.getByLabel('Password again').fill(KEY)
  const locked = await download(page, ADD)
  await expect(inspect(locked.bytes)).rejects.toThrow(/password/i)

  await page.goto('/merge') // the other tools refuse it
  await addBytes(page, locked.name, locked.bytes)
  await expect(page.getByRole('alert')).toContainText('password-protected')

  await page.goto('/unlock')
  await addBytes(page, locked.name, locked.bytes)
  await page.getByLabel('The PDF’s password').fill(KEY.toLowerCase())
  await page.getByRole('button', { name: REMOVE }).click()
  await expect(page.getByRole('alert')).toContainText("isn't right", { timeout: 15_000 })
  await page.getByLabel('The PDF’s password').fill(KEY)
  const open = await download(page, REMOVE)
  expect(await inspect(open.bytes)).toEqual(await inspect(new Uint8Array(fixture('memo-3-pages.pdf'))))
})
