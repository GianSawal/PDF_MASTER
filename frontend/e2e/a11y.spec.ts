import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { addFixtures } from './helpers'


async function scan(page: import('@playwright/test').Page) {
  // Wait for the page fade-in to finish; mid-fade colours are lighter than the real ones.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  await expect(page.getByText('Loading tool…')).toHaveCount(0)
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
}

const views: [string, string, string[]][] = [
  ['directory', '/', []],
  ['merge (empty)', '/merge', []],
  ['merge (files + error)', '/merge', ['mixed.pdf', 'not-a-pdf.pdf']],
  ['split', '/split', ['mixed.pdf']],
  ['organize', '/organize', ['mixed.pdf']],
]

for (const [label, url, files] of views) {
  test(`no WCAG A/AA violations: ${label}`, async ({ page }) => {
    await page.goto(url)
    if (files.length) {
      await addFixtures(page, ...files)
      await expect(page.locator('canvas').first()).toBeVisible()
    }
    const { violations } = await scan(page)
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
  })
}

test('keyboard focus is visible, starting with the skip link', async ({ page, browserName }) => {
  // WebKit (like Safari) doesn't Tab to links by default; Option+Tab does.
  test.skip(browserName === 'webkit', 'Safari tabs to links only with Option+Tab; covered in Chromium and Firefox')
  await page.goto('/')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeVisible()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const outline = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!)
    return `${s.outlineStyle} ${s.outlineWidth}`
  })
  expect(outline).toBe('solid 2px')
})

/** Clicks a link and records every inline transform on <main> during the next 1.5 s (lazy routes can be slow under load). */
async function transformsDuringNavigation(page: import('@playwright/test').Page) {
  await page.getByRole('link', { name: /Split PDF/ }).waitFor()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  return page.evaluate(async () => {
    const seen = new Set<string>()
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent?.includes('Split PDF'))!
    link.click()
    const end = performance.now() + 1500
    while (performance.now() < end) {
      const main = document.querySelector('main')
      if (main) seen.add(main.style.transform || 'none')
      await new Promise(requestAnimationFrame)
    }
    return [...seen]
  })
}

test('reduced motion: no movement on page change and CSS animations stop', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  expect(await transformsDuringNavigation(page)).toEqual(['none'])
  const durations = await page.evaluate(() => {
    const el = document.createElement('div')
    el.className = 'animate-spin transition-colors'
    document.body.append(el)
    const s = getComputedStyle(el)
    return [s.animationDuration, s.transitionDuration]
  })
  expect(durations.map((d) => parseFloat(d) < 0.001)).toEqual([true, true])
})

test('without reduced motion the page change does move (control)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  expect((await transformsDuringNavigation(page)).some((t) => t.includes('translate'))).toBe(true)
})
