// Phase 2, Step 6: placement accuracy of signatures and stamps on every rotation × crop combination.
// Marks are placed through the real tools, exported, and the export is reopened in the same tool:
// the ink pdf.js draws must sit where the preview drew the mark, the right way up.
// Uses no app source modules, so it also runs against a production build.
import { expect, test, type Page } from '@playwright/test'
import { addBytes, download, expectNoUploads, fixture, watchNetwork } from './helpers'

test.use({ viewport: { width: 1400, height: 1100 } })
// Each test renders up to 18 pages, half of them at 200%: allow for a busy machine running all browsers.
test.setTimeout(120_000)

// marks-pages.pdf, as displayed (points): A4 /Rotate 0/90/180/270, the same cropped to 400 × 500, Letter landscape.
const SHOWN: [number, number][] = [
  [595.28, 841.89], [841.89, 595.28], [595.28, 841.89], [841.89, 595.28],
  [400, 500], [500, 400], [400, 500], [500, 400],
  [792, 612],
]
const PAGES = SHOWN.length

type Frac = { l: number; t: number; r: number; b: number }

async function open(page: Page, tool: 'sign' | 'stamp', name: string, bytes: Uint8Array) {
  if (!page.url().includes(`/${tool}`)) await page.goto(`/${tool}`)
  await addBytes(page, name, bytes)
  await expect(page.getByRole('heading', { name: `${PAGES} pages` })).toBeVisible()
}

/** Shows page n and waits until its canvas is drawn (at `scale`, if given). */
async function goTo(page: Page, n: number, scale?: number) {
  await page.getByRole('button', { name: new RegExp(`^Page ${n}( ?,|$)`) }).click()
  await expect(page.locator('[role="group"][aria-label^="Page "]')).toHaveAttribute('aria-label', `Page ${n}`)
  const drawn = scale ? `[data-rendered="${n - 1}@${scale}"]` : `[data-rendered^="${n - 1}@"]`
  // Rendering at 200% can take several seconds when all browsers run at once.
  await expect(page.locator(`[data-page-canvas]${drawn}`)).toBeAttached({ timeout: 20_000 })
}

/** Clicks the shown page, after placing has started (its hint bar resizes the page view). */
async function clickAt(page: Page, fx: number, fy: number) {
  await expect(page.getByRole('button', { name: 'place it in the centre' })).toBeVisible()
  const o = (await page.locator('[role="group"][aria-label^="Page "]').boundingBox())!
  await page.mouse.click(o.x + o.width * fx, o.y + o.height * fy)
}

/** Each mark's box on the shown page, as fractions of the page. */
const previewBoxes = (page: Page) =>
  page.evaluate(() => {
    const o = document.querySelector('[role="group"][aria-label^="Page "]')!.getBoundingClientRect()
    return [...document.querySelectorAll('[data-mark]')].map((m) => {
      const r = m.getBoundingClientRect()
      return { l: (r.left - o.left) / o.width, t: (r.top - o.top) / o.height, r: (r.right - o.left) / o.width, b: (r.bottom - o.top) / o.height }
    })
  })

/**
 * Coloured ink on the shown page's canvas (pdf.js render), as fractions of the page: the bounding
 * box of blue and of red pixels, and the heights (top to bottom) of the bands of pixel rows with red ink
 * inside the red box's frame — an upright stamp has its tall word band above its short date band.
 * A pixel counts only with a same-coloured horizontal neighbour: the canvas draws the page's black
 * label text with 1-pixel coloured (sub-pixel) fringes, which must not count as mark ink.
 */
const ink = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-page-canvas] canvas') as HTMLCanvasElement
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const box = () => ({ l: Infinity, t: Infinity, r: -Infinity, b: -Infinity })
    const [blue, red] = [box(), box()]
    const redAt = new Uint8Array(c.width * c.height)
    const grow = (bx: ReturnType<typeof box>, x: number, y: number) => {
      bx.l = Math.min(bx.l, x); bx.t = Math.min(bx.t, y); bx.r = Math.max(bx.r, x + 1); bx.b = Math.max(bx.b, y + 1)
    }
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const at = (x: number) => (y * c.width + x) * 4
        const isBlue = (k: number) => d[k + 2] > 120 && d[k] < 110 && d[k + 1] < 130 && d[k + 2] - d[k] > 60
        const isRed = (k: number) => d[k] > 150 && d[k + 1] < 110 && d[k + 2] < 110 && d[k] - d[k + 1] > 80
        const k = at(x)
        const [l, rt] = [at(Math.max(0, x - 1)), at(Math.min(c.width - 1, x + 1))]
        if (isBlue(k) && (isBlue(l) || isBlue(rt))) grow(blue, x, y)
        if (isRed(k) && (isRed(l) || isRed(rt))) {
          grow(red, x, y)
          redAt[y * c.width + x] = 1
        }
      }
    const frac = (bx: ReturnType<typeof box>) => ({ l: bx.l / c.width, t: bx.t / c.height, r: bx.r / c.width, b: bx.b / c.height })
    // Rows with ink, inside the frame: skip 8% of the box on each side.
    const [mx, my] = [Math.ceil((red.r - red.l) * 0.08), Math.ceil((red.b - red.t) * 0.08)]
    const bands: number[] = []
    let run = 0
    for (let y = red.t + my; y < red.b - my; y++) {
      let inked = false
      for (let x = red.l + mx; x < red.r - mx && !inked; x++) inked = redAt[y * c.width + x] === 1
      if (inked) run++
      else if (run) {
        bands.push(run)
        run = 0
      }
    }
    if (run) bands.push(run)
    return { px: c.width, blue: frac(blue), red: frac(red), bands }
  })

/** Every edge within 1.5 pt plus one rendered pixel. */
function expectNear(got: Frac, want: Frac, n: number, px: number, what: string) {
  const [w, h] = SHOWN[n - 1]
  const tol = 1.5 + w / px
  expect(Math.abs(got.l - want.l) * w, `page ${n} ${what} left`).toBeLessThan(tol)
  expect(Math.abs(got.r - want.r) * w, `page ${n} ${what} right`).toBeLessThan(tol)
  expect(Math.abs(got.t - want.t) * h, `page ${n} ${what} top`).toBeLessThan(tol)
  expect(Math.abs(got.b - want.b) * h, `page ${n} ${what} bottom`).toBeLessThan(tol)
}

/** The part of a box given as fractions of it (e.g. the top-left corner block of an image). */
const sub = (b: Frac, l: number, t: number, r: number, bt: number): Frac => {
  const [w, h] = [b.r - b.l, b.b - b.t]
  return { l: b.l + l * w, t: b.t + t * h, r: b.l + r * w, b: b.t + bt * h }
}

/** Opens the exported file in the same tool, at 200% so the ink is measured finely. */
async function reopen(page: Page, tool: 'sign' | 'stamp', bytes: Uint8Array) {
  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await open(page, tool, 'exported.pdf', bytes)
  for (let i = 0; i < 8 && (await page.getByText('200%', { exact: true }).count()) === 0; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByText('200%', { exact: true })).toBeVisible()
}

const READ_SCALE = 2

test('signature (transparent PNG) on every rotation and crop: export matches the preview, upright', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page, 'sign', 'marks-pages.pdf', fixture('marks-pages.pdf'))
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'Upload' }) }).click()
  await page.getByTestId('signature-upload').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: fixture('signature.png') })
  await expect(page.getByText('signature.png')).toBeVisible()

  const want: Frac[] = []
  for (let n = 1; n <= PAGES; n++) {
    await goTo(page, n)
    await page.getByRole('button', { name: /^Place (signature|another)$/ }).click()
    await clickAt(page, 0.35, 0.3) // off-centre, so a wrong transform shows
    const boxes = await previewBoxes(page)
    expect(boxes, `page ${n}`).toHaveLength(1)
    want.push(boxes[0])
  }

  const { bytes } = await download(page, 'Download PDF')
  await reopen(page, 'sign', bytes)
  for (let n = 1; n <= PAGES; n++) {
    await goTo(page, n, READ_SCALE)
    const got = await ink(page)
    expectNear(got.blue, want[n - 1], n, got.px, 'signature')
    // The red block is the image's top-left 20% × 30%: the signature is upright on screen.
    expectNear(got.red, sub(want[n - 1], 0, 0, 0.2, 0.3), n, got.px, 'top-left block')
  }
  expectNoUploads(net)
})

test('signature from a phone photo (EXIF orientation): placed and exported as the photo is shown', async ({ page }) => {
  await open(page, 'sign', 'marks-pages.pdf', fixture('marks-pages.pdf'))
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'Upload' }) }).click()
  await page.getByTestId('signature-upload').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: fixture('signature-rotated.jpg') })
  await expect(page.getByText('photo.jpg')).toBeVisible()
  const want: Frac[] = []
  for (const n of [1, 2, 6]) {
    await goTo(page, n)
    await page.getByRole('button', { name: /^Place (signature|another)$/ }).click()
    await clickAt(page, 0.5, 0.5)
    const [box] = await previewBoxes(page)
    // Stored 120 × 40, shown rotated: 40 × 120 (tall).
    const [w, h] = SHOWN[n - 1]
    expect(((box.b - box.t) * h) / ((box.r - box.l) * w), `page ${n} aspect`).toBeCloseTo(3, 1)
    want.push(box)
  }
  const { bytes } = await download(page, 'Download PDF')
  await reopen(page, 'sign', bytes)
  for (const [i, n] of [1, 2, 6].entries()) {
    await goTo(page, n, READ_SCALE)
    const got = await ink(page)
    expectNear(got.blue, want[i], n, got.px, 'photo')
    // Rotated 90° clockwise, the red block (top left of the stored image) is at the top right.
    expectNear(got.red, sub(want[i], 0.7, 0, 1, 0.2), n, got.px, 'red block')
  }
})

test('stamp with date on all pages: one click, every rotation and crop matches the preview, upright', async ({ page }) => {
  const net = watchNetwork(page)
  await page.clock.setFixedTime(new Date('2026-12-15T07:45:00Z'))
  await open(page, 'stamp', 'marks-pages.pdf', fixture('marks-pages.pdf'))
  await expect(page.getByLabel('Add date and time')).toBeChecked() // RECEIVED
  await page.getByRole('radio', { name: `All pages (${PAGES})` }).check()
  await page.getByRole('button', { name: 'Place stamp' }).click()
  await clickAt(page, 0.3, 0.72)
  await expect(page.getByRole('heading', { name: `Placed (${PAGES})` })).toBeVisible()

  const want: Frac[] = []
  for (let n = 1; n <= PAGES; n++) {
    await goTo(page, n)
    const boxes = await previewBoxes(page)
    expect(boxes, `page ${n}`).toHaveLength(1)
    want.push(boxes[0])
  }

  const { bytes } = await download(page, 'Download PDF')
  await reopen(page, 'stamp', bytes)
  for (let n = 1; n <= PAGES; n++) {
    await goTo(page, n, READ_SCALE)
    const got = await ink(page)
    // The frame's outer edge is the mark box.
    expectNear(got.red, want[n - 1], n, got.px, 'stamp')
    // Upright: two lines, the tall word above the short date line (cap heights 1 : 0.42).
    const lines = got.bands.filter((b) => b >= 3) // a comma's tail below the date can show as a 1-row band
    expect(lines, `page ${n} lines`).toHaveLength(2)
    expect(lines[0] / lines[1], `page ${n} upright`).toBeGreaterThan(1.6)
  }
  expectNoUploads(net)
})
