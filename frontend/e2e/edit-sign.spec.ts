// Phase 2, Step 6: Add signature and Add stamp together — signed PDFs, phone and touch, reduced motion,
// accessibility in each state, and no document data leaving the device.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { PDFDocument, PDFSignature } from 'pdf-lib'
import { addBytes, download, expectNoUploads, fixture, inspect, watchNetwork } from './helpers'


const BASE = process.env.BASE_URL ?? 'http://localhost:5173'

async function open(page: Page, tool: 'sign' | 'stamp', name = 'memo-3-pages.pdf') {
  await page.goto(`/${tool}`)
  await addBytes(page, name, fixture(name))
  await expect(page.locator('[data-page-canvas] canvas')).toBeAttached()
}

const option = (page: Page, name: string) => page.locator('label').filter({ has: page.getByRole('radio', { name, exact: true }) })
const overlay = (page: Page) => page.locator('[role="group"][aria-label^="Page "]')

async function typeName(page: Page, name: string) {
  await option(page, 'Type').click()
  await page.getByLabel('Your name').fill(name)
  await expect(page.getByRole('button', { name: /^Place (signature|another)$/ })).toBeEnabled() // fonts loaded
}

async function scan(page: Page) {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  await expect(page.getByText('Loading tool…')).toHaveCount(0)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
}

test.describe('signed PDF', () => {
  for (const tool of ['sign', 'stamp'] as const) {
    test(`${tool}: warns the digital signature will stop verifying; the signature field is kept`, async ({ page }) => {
      const net = watchNetwork(page)
      await open(page, tool, 'signed.pdf')
      await expect(page.getByText('Digitally signed. Adding marks changes the file, so that digital signature will no longer verify.')).toBeVisible()
      if (tool === 'sign') await typeName(page, 'Ana Cruz')
      await page.getByRole('button', { name: /^Place (signature|stamp)$/ }).click()
      await page.getByRole('button', { name: 'place it in the centre' }).click()
      const { name, bytes } = await download(page, 'Download PDF')
      expect(name).toBe(tool === 'sign' ? 'signed_signature-added.pdf' : 'signed_stamped.pdf')
      const fields = (await PDFDocument.load(bytes)).getForm().getFields()
      expect(fields.map((f) => [f.getName(), f instanceof PDFSignature])).toEqual([['Signature1', true]])
      expectNoUploads(net)
    })
  }
})

async function phone(browser: Browser, extra: { reducedMotion?: 'reduce' | 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: BASE, ...extra })
  return { ctx, page: await ctx.newPage() }
}

/** Waits for the settings drawer to finish sliding (a 200 ms transition). */
const drawerSettled = (page: Page) =>
  page.locator('aside[aria-label="Settings"]').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined))

async function toggleDrawer(page: Page) {
  await page.getByRole('button', { name: /^Settings · / }).click()
  await drawerSettled(page)
}

/** Taps the shown page at a fraction of it, once the drawer has settled and the page is on screen. */
async function tapPage(page: Page, fx: number, fy: number) {
  await expect(page.getByRole('button', { name: 'place it in the centre' })).toBeVisible() // the hint bar resizes the page view
  await drawerSettled(page)
  await overlay(page).scrollIntoViewIfNeeded()
  const o = (await overlay(page).boundingBox())!
  await page.touchscreen.tap(o.x + o.width * fx, o.y + o.height * fy)
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test.describe('phone', () => {
  test('stamp: settings in the drawer, it closes when placing starts, tap places, download works', async ({ browser }) => {
    const { ctx, page } = await phone(browser)
    const net = watchNetwork(page)
    await open(page, 'stamp')
    const drawer = page.getByRole('button', { name: /^Settings · / })
    await toggleDrawer(page)
    await option(page, 'APPROVED').click()
    await page.getByRole('button', { name: 'Place stamp' }).click()
    await expect(drawer).toHaveAttribute('aria-expanded', 'false') // closed, so the page can be tapped
    await tapPage(page, 0.5, 0.3)
    await expect(drawer).toHaveText(/1 mark/)
    expect(await noSideScroll(page)).toBe(true)
    await toggleDrawer(page)
    const { bytes } = await download(page, 'Download PDF')
    expect((await inspect(bytes))[0].text).toContain('APPROVED')
    expectNoUploads(net)
    await ctx.close()
  })

  test('signature: draw with a finger (touch events), place with a tap, move by dragging', async ({ browser, browserName }) => {
    // Playwright can send real multi-point touch sequences only through Chromium's DevTools protocol.
    test.skip(browserName !== 'chromium', 'touch drawing needs CDP touch events; other browsers covered by the tap test below')
    const { ctx, page } = await phone(browser)
    const net = watchNetwork(page)
    await open(page, 'sign')
    const cdp = await ctx.newCDPSession(page)
    const touch = async (type: string, x?: number, y?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: x === undefined ? [] : [{ x, y: y! }] })
    const swipe = async (from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) => {
      await touch('touchStart', from.x, from.y)
      for (let i = 1; i <= steps; i++) await touch('touchMove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
      await touch('touchEnd')
    }

    const drawer = page.getByRole('button', { name: /^Settings · / })
    await toggleDrawer(page)
    const pad = (await page.getByTestId('draw-pad').boundingBox())!
    await swipe({ x: pad.x + 30, y: pad.y + 110 }, { x: pad.x + pad.width - 30, y: pad.y + 40 })
    await expect(page.getByRole('img', { name: 'Signature drawing, 1 stroke' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Place signature' })).toBeEnabled()
    await page.getByRole('button', { name: 'Place signature' }).click()
    await expect(drawer).toHaveAttribute('aria-expanded', 'false')
    await tapPage(page, 0.5, 0.5)
    const mark = page.locator('[data-mark]')
    await expect(mark).toHaveCount(1)
    const before = (await mark.boundingBox())!
    await swipe({ x: before.x + before.width / 2, y: before.y + before.height / 2 }, { x: before.x + before.width / 2 - 60, y: before.y + before.height / 2 + 80 })
    const after = (await mark.boundingBox())!
    expect(after.x - before.x).toBeCloseTo(-60, -1)
    expect(after.y - before.y).toBeCloseTo(80, -1)

    await toggleDrawer(page)
    const { bytes } = await download(page, 'Download PDF')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(3)
    expect(bytes.length).toBeGreaterThan(fixture('memo-3-pages.pdf').length + 500) // the drawing was added
    expectNoUploads(net)
    await ctx.close()
  })

  test('signature: typed on a phone and placed with a tap', async ({ browser }) => {
    const { ctx, page } = await phone(browser)
    await open(page, 'sign')
    await toggleDrawer(page)
    await typeName(page, 'Ana Cruz')
    await page.getByRole('button', { name: 'Place signature' }).click()
    await tapPage(page, 0.5, 0.7)
    await expect(page.locator('[data-mark]')).toHaveCount(1)
    expect(await noSideScroll(page)).toBe(true)
    await ctx.close()
  })
})

test.describe('reduced motion', () => {
  for (const [pref, moving] of [['reduce', false], ['no-preference', true]] as const) {
    test(`${pref}: the phone settings drawer ${moving ? 'slides' : 'does not animate'}`, async ({ browser }) => {
      const { ctx, page } = await phone(browser, { reducedMotion: pref })
      await open(page, 'stamp')
      const duration = await page.locator('aside[aria-label="Settings"]').evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))
      if (moving) expect(duration).toBeGreaterThan(0.1)
      else expect(duration).toBeLessThan(0.001)
      await ctx.close()
    })
  }
})

test.describe('accessibility (WCAG 2.1 A/AA)', () => {
  test('signature tool in each state', async ({ page }) => {
    await page.goto('/sign')
    expect(await scan(page), 'empty').toEqual([])
    await addBytes(page, 'signed.pdf', fixture('signed.pdf'))
    await expect(page.locator('[data-page-canvas] canvas')).toBeAttached()
    expect(await scan(page), 'draw, signed-file warning').toEqual([])
    await option(page, 'Type').click()
    await page.getByLabel('Your name').fill('Ana 漢')
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await scan(page), 'type, unsupported character').toEqual([])
    await option(page, 'Upload').click()
    await page.getByTestId('signature-upload').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: fixture('not-a-pdf.pdf') })
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await scan(page), 'upload error').toEqual([])
    await page.getByTestId('signature-upload').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: fixture('signature.png') })
    await page.getByRole('button', { name: 'Place signature' }).click()
    await page.getByRole('button', { name: 'place it in the centre' }).click()
    expect(await scan(page), 'placed').toEqual([])
  })

  test('stamp tool in each state', async ({ page }) => {
    await page.goto('/stamp')
    expect(await scan(page), 'empty').toEqual([])
    await addBytes(page, 'memo-3-pages.pdf', fixture('memo-3-pages.pdf'))
    await expect(page.getByRole('button', { name: 'Place stamp' })).toBeEnabled()
    expect(await scan(page), 'file open').toEqual([])
    await option(page, 'Custom text').click()
    await page.getByLabel('Stamp text').fill('漢')
    await page.getByRole('radio', { name: 'These pages:' }).check()
    await page.getByLabel('Pages to stamp').fill('9')
    expect(await scan(page), 'custom text and range errors').toEqual([])
    await option(page, 'DRAFT').click()
    await page.getByRole('radio', { name: 'All pages (3)' }).check()
    await page.getByRole('button', { name: 'Place stamp' }).click()
    await page.getByRole('button', { name: 'place it in the centre' }).click()
    expect(await scan(page), 'placed on all pages').toEqual([])
  })

  for (const tool of ['sign', 'stamp'] as const) {
    test(`${tool} on a phone with the settings drawer open`, async ({ browser }) => {
      const { ctx, page } = await phone(browser)
      await open(page, tool)
      await toggleDrawer(page)
      await expect(page.locator('#pe-panel')).not.toHaveAttribute('inert')
      expect(await scan(page)).toEqual([])
      await ctx.close()
    })
  }
})
