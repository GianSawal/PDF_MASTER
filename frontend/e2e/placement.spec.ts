// Shared placement editor, exercised through the dev-only page /__dev/placement.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { degrees, PDFDocument } from 'pdf-lib'
import { fromView, geometryOf, viewSize, type PageGeometry } from '../src/lib/geometry'
import { addBytes, download, expectNoUploads, watchNetwork } from './helpers'

// Page 1: A4 · 2: /Rotate 90 · 3: /Rotate 180 · 4: /Rotate 270 · 5: crop offset · 6: crop offset + /Rotate 90
const PAGES: { rotate: number; crop?: [number, number, number, number] }[] = [
  { rotate: 0 }, { rotate: 90 }, { rotate: 180 }, { rotate: 270 }, { rotate: 0, crop: [50, 60, 400, 500] }, { rotate: 90, crop: [50, 60, 400, 500] },
]
const A4 = [595.28, 841.89]
const geom = (n: number): PageGeometry => {
  const p = PAGES[n - 1]
  const [x, y, w, h] = p.crop ?? [0, 0, A4[0], A4[1]]
  return geometryOf([x, y, x + w, y + h], p.rotate)
}

test.skip(!!process.env.BASE_URL, 'dev-only page; not in production builds')

async function open(page: Page) {
  const doc = await PDFDocument.create()
  for (const p of PAGES) {
    const pg = doc.addPage(A4 as [number, number])
    pg.setRotation(degrees(p.rotate))
    if (p.crop) pg.setCropBox(...p.crop)
  }
  await page.goto('/__dev/placement')
  await addBytes(page, 'geometry.pdf', await doc.save())
  await expect(page.getByRole('heading', { name: '6 pages' })).toBeVisible()
  // The dev page loads its font and test image first; the hint shows once clicks place marks.
  await expect(page.getByRole('button', { name: 'place it in the centre' })).toBeVisible()
}

const overlay = (page: Page) => page.locator('[role="group"][aria-label^="Page "]')
const marks = async (page: Page) => JSON.parse((await page.getByTestId('marks-json').textContent())!) as { label: string; page: number; cx: number; cy: number; w: number; h: number }[]

async function goTo(page: Page, n: number) {
  await page.getByRole('button', { name: new RegExp(`^Page ${n}( ?,|$)`) }).click()
  await expect(page.getByText(`Page ${n} of 6`)).toBeVisible()
  await expect(overlay(page)).toHaveAttribute('aria-label', `Page ${n}`)
  await expect(page.locator('[data-page-canvas] canvas')).toBeAttached()
}

/** Clicks at a fraction of the displayed page and returns the PDF point that should result. */
async function clickAt(page: Page, n: number, fx: number, fy: number) {
  const box = (await overlay(page).boundingBox())!
  const g = geom(n)
  const scale = box.width / viewSize(g, 1).width
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy)
  return { expected: fromView(g, scale, { x: box.width * fx, y: box.height * fy }), scale, box }
}

test('a click places the mark exactly there on every rotation and crop', async ({ page }) => {
  await open(page)
  for (let n = 1; n <= 6; n++) {
    await goTo(page, n)
    const { expected, scale } = await clickAt(page, n, 0.3, 0.4)
    const m = (await marks(page)).at(-1)!
    expect(m.page, `page ${n}`).toBe(n - 1)
    // Within one screen pixel: Firefox and WebKit deliver whole-pixel pointer positions.
    expect(Math.abs(m.cx - expected.x), `page ${n} x`).toBeLessThan(1 / scale)
    expect(Math.abs(m.cy - expected.y), `page ${n} y`).toBeLessThan(1 / scale)
    expect([m.w, m.h]).toEqual([120, 40])
  }
  // Rail shows a mark count per page.
  await expect(page.getByRole("button", { name: /^Page 6 ?, 1 mark$/ })).toBeVisible()
})

test('marks are drawn where they are stored: canvas and overlay line up at every zoom', async ({ page }) => {
  await open(page)
  await goTo(page, 2) // rotated 90
  await page.getByRole('button', { name: 'place it in the centre' }).click()
  const markEl = page.locator('[data-mark]')
  await expect(markEl).toHaveCount(1)
  // All three boxes read at one moment: the canvas is swapped for a new one after each re-render.
  const frac = () =>
    page.evaluate(() => {
      const o = document.querySelector('[role="group"][aria-label^="Page "]')!.getBoundingClientRect()
      const c = document.querySelector('[data-page-canvas] canvas')?.getBoundingClientRect() ?? { width: Infinity, height: Infinity }
      const m = document.querySelector('[data-mark]')!.getBoundingClientRect()
      return { canvasW: c.width - o.width, canvasH: c.height - o.height, x: (m.x - o.x) / o.width, y: (m.y - o.y) / o.height, w: m.width / o.width }
    })
  const fit = await frac()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(async () => Math.abs((await frac()).canvasW)).toBeLessThan(0.6) // canvas re-rendered at the new size
    const z = await frac()
    expect(Math.abs(z.canvasH)).toBeLessThan(0.6)
    expect(Math.abs(z.x - fit.x)).toBeLessThan(0.002)
    expect(Math.abs(z.y - fit.y)).toBeLessThan(0.002)
    expect(Math.abs(z.w - fit.w)).toBeLessThan(0.002)
  }
})

test('drag to move and corner-drag to resize, with one undo step each', async ({ page }) => {
  await open(page)
  await goTo(page, 4) // rotated 270
  await page.getByLabel('Place boxes on click').uncheck()
  await page.getByLabel('Place boxes on click').check()
  const { scale } = await clickAt(page, 4, 0.5, 0.5)
  await page.getByLabel('Place boxes on click').uncheck()
  const before = (await marks(page))[0]

  const mark = page.locator('[data-mark]')
  const b = (await mark.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 + 30, { steps: 5 })
  await page.mouse.up()
  const moved = (await marks(page))[0]
  // On a 270° page, screen-right is PDF-down and screen-down is PDF-left.
  expect(moved.cx - before.cx).toBeCloseTo(-30 / scale, 0)
  expect(moved.cy - before.cy).toBeCloseTo(-60 / scale, 0)

  // Resize from the bottom-right handle; top-left corner on screen stays put.
  const b2 = (await mark.boundingBox())!
  const handle = page.locator('[data-handle="1,1"]')
  const h = (await handle.boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + h.width / 2 + 120, h.y + h.height / 2 + 5, { steps: 5 })
  await page.mouse.up()
  const b3 = (await mark.boundingBox())!
  expect(Math.abs(b3.x - b2.x)).toBeLessThan(1)
  expect(Math.abs(b3.y - b2.y)).toBeLessThan(1)
  const resized = (await marks(page))[0]
  expect(resized.w).toBeGreaterThan(before.w + 50)
  expect(resized.w / resized.h).toBeCloseTo(3, 1)

  await page.getByRole('button', { name: 'Undo' }).click()
  expect((await marks(page))[0]).toEqual(moved)
  await page.keyboard.press('Control+z')
  expect((await marks(page))[0]).toEqual(before)
  await page.keyboard.press('Control+y')
  expect((await marks(page))[0]).toEqual(moved)
})

test('keyboard: place, nudge in screen direction, resize, delete', async ({ page }) => {
  await open(page)
  await goTo(page, 3) // rotated 180
  await page.getByRole('button', { name: 'place it in the centre' }).click()
  const mark = page.getByRole('button', { name: /^Box B1, page 3/ })
  await expect(mark).toBeFocused()
  const start = (await marks(page))[0]
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowDown')
  const nudged = (await marks(page))[0]
  // 180°: screen-right is PDF-left, screen-down is PDF-up.
  expect(nudged.cx).toBeCloseTo(start.cx - 1, 1)
  expect(nudged.cy).toBeCloseTo(start.cy + 10, 1)
  await page.keyboard.press('+')
  expect((await marks(page))[0].w).toBeCloseTo(132, 0)
  await page.keyboard.press('-')
  expect((await marks(page))[0].w).toBeCloseTo(120, 0)
  await expect(mark).toHaveAccessibleDescription(/arrow keys move/)
  await page.keyboard.press('Delete')
  expect(await marks(page)).toEqual([])
  await expect(page.getByText('Nothing placed yet.')).toBeVisible()
})

test('a click at the page edge keeps the whole mark on the page', async ({ page }) => {
  await open(page)
  await goTo(page, 5) // cropped
  await clickAt(page, 5, 0.995, 0.995)
  const o = (await overlay(page).boundingBox())!
  const m = (await page.locator('[data-mark]').boundingBox())!
  expect(m.x + m.width).toBeLessThanOrEqual(o.x + o.width + 0.5)
  expect(m.y + m.height).toBeLessThanOrEqual(o.y + o.height + 0.5)
})

test('mark list jumps to the page; remove from list', async ({ page }) => {
  await open(page)
  await clickAt(page, 1, 0.5, 0.5)
  await goTo(page, 6)
  await page.getByRole('button', { name: /^Box B1 · page 1/ }).click()
  await expect(page.getByText('Page 1 of 6')).toBeVisible()
  await page.getByRole('button', { name: 'Remove Box B1 on page 1' }).click()
  expect(await marks(page)).toEqual([])
})

test('phone: tap to place, settings drawer opens and closes', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: 'http://localhost:5173' })
  const page = await ctx.newPage()
  await open(page)
  const drawer = page.getByRole('button', { name: /^Settings · / })
  await expect(drawer).toHaveAttribute('aria-expanded', 'false')
  // Closed drawer: content is inert (no keyboard or screen-reader access) and off screen.
  await expect(page.locator('#pe-panel')).toHaveAttribute('inert', '')
  await expect(page.getByRole('button', { name: 'Undo' })).not.toBeInViewport()
  const box = (await overlay(page).boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 3)
  await expect(drawer).toHaveText(/1 mark/)
  await drawer.click()
  await expect(page.locator('#pe-panel')).not.toHaveAttribute('inert')
  await expect(page.getByRole('button', { name: /^Box B1 · page 1/ })).toBeInViewport()
  await drawer.click()
  await expect(drawer).toHaveAttribute('aria-expanded', 'false')
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  await ctx.close()
})

test('no accessibility violations with marks placed', async ({ page }) => {
  await open(page)
  await clickAt(page, 2, 0.5, 0.5)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
})

test('preview = export: the exported page shows each mark where the preview drew it, upright', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page)
  const content = page.getByLabel('Content')
  type Frac = { l: number; t: number; r: number; b: number }
  const previews: { image: Frac; text: Frac }[] = []
  for (let n = 1; n <= 6; n++) {
    await goTo(page, n)
    await content.selectOption('image')
    await clickAt(page, n, 0.3, 0.3)
    await content.selectOption('text')
    await clickAt(page, n, 0.68, 0.7)
    await expect(page.locator('[data-mark]')).toHaveCount(2)
    previews.push(
      await page.evaluate(() => {
        const o = document.querySelector('[role="group"][aria-label^="Page "]')!.getBoundingClientRect()
        const rel = (r: { left: number; top: number; right: number; bottom: number }) => ({ l: (r.left - o.left) / o.width, t: (r.top - o.top) / o.height, r: (r.right - o.left) / o.width, b: (r.bottom - o.top) / o.height })
        const lines = [...document.querySelectorAll('[data-text-line]')].map((g) => g.getBoundingClientRect())
        return {
          image: rel(document.querySelector('[data-mark] img')!.getBoundingClientRect()),
          text: rel({ left: Math.min(...lines.map((r) => r.left)), top: Math.min(...lines.map((r) => r.top)), right: Math.max(...lines.map((r) => r.right)), bottom: Math.max(...lines.map((r) => r.bottom)) }),
        }
      }),
    )
  }

  const { bytes } = await download(page, 'Export marked PDF')
  // Render the exported file with pdf.js in the page and find the ink: image (red/blue, left half) and text (red, right half).
  const rendered = await page.evaluate(async (data) => {
    const mod = '/src/lib/pdfjs.ts'
    const { openPdf } = await import(/* @vite-ignore */ mod)
    const pdf = await openPdf(new Uint8Array(data)).promise
    const out = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i)
      const vp = p.getViewport({ scale: 2 })
      const c = document.createElement('canvas')
      ;[c.width, c.height] = [Math.round(vp.width), Math.round(vp.height)]
      await p.render({ canvas: c, viewport: vp }).promise
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
      const box = () => ({ l: Infinity, t: Infinity, r: -Infinity, b: -Infinity })
      const [image, blue, text] = [box(), box(), box()]
      const grow = (bx: ReturnType<typeof box>, x: number, y: number) => {
        bx.l = Math.min(bx.l, x); bx.t = Math.min(bx.t, y); bx.r = Math.max(bx.r, x + 1); bx.b = Math.max(bx.b, y + 1)
      }
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          const k = (y * c.width + x) * 4
          const [r, g, b] = [d[k], d[k + 1], d[k + 2]]
          const isRed = r > 120 && g < 100 && b < 100
          const isBlue = b > 120 && r < 100 && g < 100
          if (!isRed && !isBlue) continue
          if (x < c.width / 2) grow(image, x, y)
          else grow(text, x, y)
          if (isBlue) grow(blue, x, y)
        }
      const frac = (bx: ReturnType<typeof box>) => ({ l: bx.l / c.width, t: bx.t / c.height, r: bx.r / c.width, b: bx.b / c.height })
      out.push({ image: frac(image), blue: frac(blue), text: frac(text), w: vp.width / 2, h: vp.height / 2 })
    }
    await pdf.loadingTask.destroy()
    return out
  }, [...bytes])

  for (let i = 0; i < 6; i++) {
    const want = previews[i]
    const got = rendered[i]
    // Within 1.5 pt on every edge.
    const near = (a: Frac, b: Frac, what: string) => {
      expect(Math.abs(a.l - b.l) * got.w, `page ${i + 1} ${what} left`).toBeLessThan(1.5)
      expect(Math.abs(a.r - b.r) * got.w, `page ${i + 1} ${what} right`).toBeLessThan(1.5)
      expect(Math.abs(a.t - b.t) * got.h, `page ${i + 1} ${what} top`).toBeLessThan(1.5)
      expect(Math.abs(a.b - b.b) * got.h, `page ${i + 1} ${what} bottom`).toBeLessThan(1.5)
    }
    near(got.image, want.image, 'image')
    near(got.text, want.text, 'text')
    // Upright: the blue quarter is the image's top-left quarter.
    near(got.blue, { l: want.image.l, t: want.image.t, r: (want.image.l + want.image.r) / 2, b: (want.image.t + want.image.b) / 2 }, 'image top-left')
  }
  expectNoUploads(net)
})

test('at a fixed zoom, every page is drawn when paging through (the page box remounts per page)', async ({ page }) => {
  // Regression: a render finishing while the page box remounted was lost, leaving the page blank.
  await open(page)
  for (let i = 0; i < 8 && (await page.getByText('200%', { exact: true }).count()) === 0; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByText('200%', { exact: true })).toBeVisible()
  for (const n of [1, 2, 3, 4, 5, 6, 5, 2]) {
    await page.getByRole('button', { name: new RegExp(`^Page ${n}( ?,|$)`) }).click()
    await expect(page.locator(`[data-page-canvas][data-rendered="${n - 1}@2"] canvas`), `page ${n}`).toBeAttached()
  }
})
