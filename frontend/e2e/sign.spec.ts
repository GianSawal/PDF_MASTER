// Add signature (Phase 2, Step 4). Released at /sign.
import { expect, test, type Page } from '@playwright/test'
import { degrees, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib'
import { addBytes, download, expectNoUploads, inspect, watchNetwork } from './helpers'


/** Page 1 upright A4, page 2 /Rotate 90. */
async function sourcePdf() {
  const doc = await PDFDocument.create()
  doc.addPage([595.28, 841.89])
  doc.addPage([595.28, 841.89]).setRotation(degrees(90))
  return doc.save()
}

async function open(page: Page) {
  await page.goto('/sign')
  await expect(page.getByRole('heading', { name: 'Add signature' })).toBeVisible()
  await addBytes(page, 'Leave form.pdf', await sourcePdf())
  await expect(page.getByRole('heading', { name: '2 pages' })).toBeVisible()
  await expect(page.locator('[data-page-canvas] canvas')).toBeAttached()
}

async function draw(page: Page) {
  const pad = (await page.getByTestId('draw-pad').boundingBox())!
  const pts = [[0.15, 0.7], [0.25, 0.3], [0.35, 0.65], [0.5, 0.35], [0.65, 0.7], [0.85, 0.4]]
  await page.mouse.move(pad.x + pad.width * pts[0][0], pad.y + pad.height * pts[0][1])
  await page.mouse.down()
  for (const [x, y] of pts.slice(1)) await page.mouse.move(pad.x + pad.width * x, pad.y + pad.height * y, { steps: 6 })
  await page.mouse.up()
}

/** Places the current signature in the middle of the shown page. */
async function placeCentre(page: Page) {
  await page.getByRole('button', { name: /^Place (signature|another)$/ }).click()
  await page.getByRole('button', { name: 'place it in the centre' }).click()
}

/** Image XObjects drawn on each page, with whether each has a transparency mask. */
async function imagesPerPage(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map((p) => {
    const xo = p.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)
    if (!xo) return []
    return xo.entries().map(([, ref]) => {
      const s = doc.context.lookup(ref as PDFRef) as PDFRawStream
      return { subtype: s.dict.get(PDFName.of('Subtype'))?.toString(), mask: s.dict.has(PDFName.of('SMask')), filter: String(s.dict.get(PDFName.of('Filter'))) }
    })
  })
}

async function fontNames(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return [...doc.context.enumerateIndirectObjects()]
    .map(([, o]) => o)
    .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of('Type'))?.toString() === '/FontDescriptor')
    .map((d) => d.get(PDFName.of('FontName'))!.toString())
}

test('explains it is a visual mark, and download waits for a placed signature', async ({ page }) => {
  await open(page)
  await expect(page.getByText(/visual mark/)).toBeVisible()
  await expect(page.getByText(/not a certificate-based digital/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Place signature' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled()
  await expect(page.getByText('Saves as Leave form_signature-added.pdf')).toBeVisible()
})

test('draw: undo stroke and clear, then place on two pages; exported as a transparent image, nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page)
  await draw(page)
  await draw(page)
  await expect(page.getByRole('img', { name: 'Signature drawing, 2 strokes' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo stroke' }).click()
  await expect(page.getByRole('img', { name: 'Signature drawing, 1 stroke' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.getByRole('img', { name: 'Signature drawing pad, empty' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Place signature' })).toBeDisabled()

  await page.getByText('Blue', { exact: true }).click()
  await draw(page)
  await placeCentre(page)
  await page.getByRole('button', { name: /^Page 2/ }).click()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await placeCentre(page)
  await expect(page.locator('[data-mark]')).toHaveCount(1) // one on this page
  await expect(page.getByRole('heading', { name: 'Placed (2)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Drawn signature · page 1' })).toBeVisible()

  const { name, bytes } = await download(page, 'Download PDF')
  expect(name).toBe('Leave form_signature-added.pdf')
  const images = await imagesPerPage(bytes)
  expect(images.map((p) => p.length)).toEqual([1, 1])
  expect(images[0][0]).toMatchObject({ subtype: '/Image', mask: true }) // transparent background
  expect((await inspect(bytes)).map((p) => p.rotate)).toEqual([0, 90])
  expectNoUploads(net)
})

test('type: a script font is embedded as a subset; characters the font lacks are refused', async ({ page }) => {
  await open(page)
  await page.getByText('Type', { exact: true }).click()
  const nameField = page.getByLabel('Your name')
  await nameField.fill('Ñoño 漢')
  await expect(page.getByRole('alert')).toHaveText(/Dancing Script can't show: 漢/)
  await expect(nameField).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('button', { name: 'Place signature' })).toBeDisabled()

  await nameField.fill('Ñoño Peña')
  // Click the font preview, as a user would (the label holds the hidden radio).
  await page.locator('label').filter({ has: page.getByRole('radio', { name: 'Great Vibes' }) }).click()
  await expect(page.getByRole('radio', { name: 'Great Vibes' })).toBeChecked()
  await placeCentre(page)
  await expect(page.getByRole('button', { name: 'Typed signature · page 1' })).toBeVisible()

  const { bytes } = await download(page, 'Download PDF')
  expect(await fontNames(bytes)).toEqual([expect.stringMatching(/^\/GreatVibes-Regular/)])
  expect(bytes.length).toBeLessThan(100_000) // a subset: the whole font is 445 KB
  const pages = await inspect(bytes)
  expect(pages[0].text.replace(/\s/g, '')).toContain('Peña')
  expect(pages[1].text).toBe('')
})

/** A PNG with a transparent background, or a JPEG, made by the browser. */
async function makeImage(page: Page, type: 'png' | 'jpeg') {
  const data = await page.evaluate(async (t) => {
    const c = Object.assign(document.createElement('canvas'), { width: 300, height: 100 })
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#123'
    ctx.fillRect(30, 30, 240, 40)
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), `image/${t}`))
    return [...new Uint8Array(await blob.arrayBuffer())]
  }, type)
  return Buffer.from(data)
}

test('upload: PNG keeps transparency, JPG is accepted, non-images are refused by content', async ({ page }) => {
  await open(page)
  await page.getByText('Upload', { exact: true }).click()
  const input = page.getByTestId('signature-upload')

  await input.setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: Buffer.from(await sourcePdf()) })
  await expect(page.getByRole('alert')).toHaveText(/isn't a PNG or JPG/)
  await expect(page.getByRole('button', { name: 'Place signature' })).toBeDisabled()

  await input.setInputFiles({ name: 'sig.png', mimeType: 'image/png', buffer: await makeImage(page, 'png') })
  await expect(page.getByText('sig.png')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await placeCentre(page)

  await input.setInputFiles({ name: 'scan.jpg', mimeType: 'image/jpeg', buffer: await makeImage(page, 'jpeg') })
  await expect(page.getByText('scan.jpg')).toBeVisible()
  await placeCentre(page)
  await expect(page.getByRole('heading', { name: 'Placed (2)' })).toBeVisible()

  const { bytes } = await download(page, 'Download PDF')
  const [first] = await imagesPerPage(bytes)
  expect(first).toHaveLength(2)
  expect(first.some((i) => i.mask)).toBe(true) // the PNG
  expect(first.some((i) => i.filter === '/DCTDecode' && !i.mask)).toBe(true) // the JPG, as JPEG data
})

test('the signature stays in memory only and is gone after leaving the tool', async ({ page }) => {
  await open(page)
  await draw(page)
  await page.getByText('Type', { exact: true }).click()
  await page.getByLabel('Your name').fill('Ana Cruz')
  await placeCentre(page)
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    dbs: (await indexedDB.databases?.())?.length ?? 0,
    caches: 'caches' in window ? (await caches.keys()).length : 0,
  }))
  expect(stored).toEqual({ local: 0, session: 0, dbs: 0, caches: 0 })

  // In-app navigation (no reload), so only unmounting can have cleared it.
  await page.getByRole('link', { name: 'All tools' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('heading', { name: 'Add signature' })).toHaveCount(0) // the tool has unmounted
  await page.goBack()
  await addBytes(page, 'Leave form.pdf', await sourcePdf())
  await expect(page.getByRole('img', { name: 'Signature drawing pad, empty' })).toBeVisible()
  await page.getByText('Type', { exact: true }).click()
  await expect(page.getByLabel('Your name')).toHaveValue('')
})

test('keyboard: choose Type, enter a name, place and download without a pointer', async ({ page }) => {
  await open(page)
  await page.getByRole('radio', { name: 'Draw' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Type' })).toBeChecked()
  await page.getByLabel('Your name').focus()
  await page.keyboard.type('Jose Rizal')
  await expect(page.getByRole('button', { name: 'Place signature' })).toBeEnabled() // fonts loaded
  await page.getByRole('button', { name: 'Place signature' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'place it in the centre' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-mark][data-selected="true"]')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  const { bytes } = await download(page, 'Download PDF')
  expect((await inspect(bytes))[0].text.replace(/\s/g, '')).toContain('Rizal')
})

