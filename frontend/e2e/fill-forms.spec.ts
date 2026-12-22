// Fill forms (Phase 4, Step 2). Unreleased: /__dev/fill-forms.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { degrees, PDFDocument } from 'pdf-lib'
import { addBytes, addFixtures, download, expectNoUploads, inspect, previewToolsAvailable, watchNetwork } from './helpers'

test.skip(!previewToolsAvailable, 'unreleased tool')

const EDITABLE = 'Download editable form'
const FLAT = 'Download flattened copy'
const list = (page: Page) => page.getByRole('region', { name: 'List of fields' })
const onPage = (page: Page, name: string) => page.locator(`[data-field="${name}"]`)
const shown = (page: Page, n: number) => expect(page.locator(`[data-drawn="${n}"] canvas`)).toBeAttached({ timeout: 20_000 })

async function open(page: Page, file = 'form.pdf') {
  await page.goto('/__dev/fill-forms')
  await addFixtures(page, file)
  await shown(page, 1)
  await expect(page.getByRole('button', { name: EDITABLE })).toBeEnabled()
}

/** Field values by name, read with pdf.js. */
async function values(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const out: Record<string, unknown> = {}
  for (let i = 1; i <= doc.numPages; i++) for (const a of await (await doc.getPage(i)).getAnnotations()) if (a.fieldName) out[a.fieldName] = a.fieldValue
  await doc.loadingTask.destroy()
  return out
}

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('every field type, on the page and in the list; both downloads; nothing uploaded', async ({ page }) => {
  const net = watchNetwork(page)
  await open(page)
  // On the page
  await onPage(page, 'applicant.name').getByRole('textbox').fill('María Peña')
  await onPage(page, 'remarks').getByRole('textbox').fill('Line one\nBudget ₱1,500')
  await onPage(page, 'agree').getByRole('checkbox').check()
  await onPage(page, 'sex').getByRole('radio', { name: 'sex: M' }).check()
  await onPage(page, 'programs').getByRole('checkbox', { name: 'Livelihood' }).check()
  // In the list; both show the same values
  const l = list(page)
  await expect(l.getByLabel('Full name')).toHaveValue('María Peña')
  await expect(l.getByRole('radio', { name: 'M', exact: true })).toBeChecked()
  await l.getByLabel('code').fill('AB-123')
  await l.getByLabel('tin').fill('123456789')
  await l.getByLabel('region').selectOption({ label: 'Bicol' })
  await l.getByRole('checkbox', { name: 'Training' }).check()
  await l.getByRole('checkbox', { name: 'Yes' }).check()
  await l.getByRole('checkbox', { name: 'No', exact: true }).check()
  await expect(l.getByRole('checkbox', { name: 'Yes' })).not.toBeChecked() // same field, one choice
  await expect(onPage(page, 'code').getByRole('textbox')).toHaveValue('AB-123')
  await expect(l.getByText('Regional Office (read-only)')).toBeVisible()
  await l.getByLabel('Place of work').fill('Baguio City')
  await shown(page, 2) // the preview follows

  const edit = await download(page, EDITABLE)
  expect(edit.name).toBe('form_filled.pdf')
  expect(await values(edit.bytes)).toMatchObject({
    'applicant.name': 'María Peña', code: 'AB-123', tin: '123456789', remarks: 'Line one\nBudget ₱1,500', agree: 'Yes', region: ['R5'],
    programs: ['Training', 'Livelihood'], first: 'No', place: 'Baguio City', prefilled: 'Already here', office: 'Regional Office',
  })
  const flat = await download(page, FLAT)
  expect(flat.name).toBe('form_filled-flattened.pdf')
  expect(await values(flat.bytes)).toEqual({})
  const [one, two] = await inspect(flat.bytes)
  for (const s of ['María Peña', 'AB-123', 'Budget ₱1,500', 'Bicol', 'Already here']) expect(one.text).toContain(s)
  expect(two.text).toContain('Baguio City')

  // The editable copy opens again with its answers
  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await addBytes(page, 'again.pdf', edit.bytes)
  await expect(list(page).getByLabel('Full name')).toHaveValue('María Peña')
  await expect(list(page).getByLabel('region')).toHaveValue('R5')
  await expect(list(page).getByRole('radio', { name: 'M', exact: true })).toBeChecked()
  expectNoUploads(net)
})

test('problems: too long and unsupported characters block, with a jump to the field; empty required only warns', async ({ page }) => {
  await open(page)
  const empty = page.getByRole('group', { name: 'Required fields still empty' })
  await expect(empty).toContainText('(2)')
  await empty.getByRole('button', { name: 'Full name' }).click()
  await expect(list(page).getByLabel('Full name')).toBeFocused()
  await list(page).getByLabel('Full name').fill('Ana 漢')
  await list(page).getByLabel('code').fill('1234567')
  await list(page).getByLabel('Place of work').focus()
  await shown(page, 2)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('漢')
  await expect(alert).toContainText('Use 6 characters or fewer. This has 7.')
  for (const name of [EDITABLE, FLAT]) await expect(page.getByRole('button', { name })).toBeDisabled()
  await alert.getByRole('button', { name: 'code' }).click()
  await expect(list(page).getByLabel('code')).toBeFocused()
  await shown(page, 1) // jumping also turns to the field's page
  await list(page).getByLabel('code').fill('123456')
  await list(page).getByLabel('Full name').fill('Ana')
  await expect(alert).toHaveCount(0)
  await expect(empty).toContainText('(1)')
  await expect(page.getByRole('button', { name: EDITABLE })).toBeEnabled()
})

/** Four pages, turned 0/90/180/270 and cropped, each with an upright text field and checkbox. */
async function turnedForm() {
  const doc = await PDFDocument.create()
  const form = doc.getForm()
  for (const r of [0, 90, 180, 270]) {
    const p = doc.addPage([595.28, 841.89])
    p.setRotation(degrees(r))
    p.setCropBox(50, 60, 400, 500)
    form.createTextField(`t${r}`).addToPage(p, { x: 250, y: 300, width: 140, height: 24, borderWidth: 1, rotate: degrees(r) })
    form.createCheckBox(`c${r}`).addToPage(p, { x: 120, y: 130, width: 20, height: 20, rotate: degrees(r) })
  }
  return doc.save()
}

test('preview = export: answers land where the box was shown, upright, on every rotation and crop', async ({ page }) => {
  await page.goto('/__dev/fill-forms')
  await addBytes(page, 'turned.pdf', await turnedForm())
  const rotations = [0, 90, 180, 270]
  const boxes: { l: number; t: number; r: number; b: number }[] = []
  const place = (name: string) =>
    onPage(page, name).evaluate((el) => {
      const [p, r] = [el.parentElement!.getBoundingClientRect(), el.getBoundingClientRect()]
      return { l: (r.left - p.left) / p.width, t: (r.top - p.top) / p.height, r: (r.right - p.left) / p.width, b: (r.bottom - p.top) / p.height }
    })
  for (const [i, r] of rotations.entries()) {
    await list(page).getByLabel(`t${r}`).fill(`Turned ${r}`)
    await shown(page, i + 1)
    await onPage(page, `c${r}`).getByRole('checkbox').check()
    boxes.push(await place(`t${r}`))
    const c = await place(`c${r}`)
    expect(c.r - c.l).toBeGreaterThan(0.03)
  }
  const { bytes } = await download(page, FLAT)
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  for (const [i, r] of rotations.entries()) {
    const p = await doc.getPage(i + 1)
    const v = p.getViewport({ scale: 1 })
    const item = (await p.getTextContent()).items.find((t) => 'str' in t && t.str === `Turned ${r}`)
    if (!item || !('str' in item)) throw new Error(`no text on page ${i + 1}`)
    const [a, b, , , x, y] = pdfjs.Util.transform(v.transform, item.transform)
    expect(Math.abs(b), 'upright').toBeLessThan(0.01)
    expect(a, 'left to right').toBeGreaterThan(0)
    const box = boxes[i]
    expect(x / v.width).toBeGreaterThan(box.l)
    expect((x + item.width) / v.width).toBeLessThan(box.r)
    expect(y / v.height).toBeLessThan(box.b)
    expect(y / v.height).toBeGreaterThan(box.t)
  }
})

test('files it cannot fill explain why', async ({ page }) => {
  for (const [file, text] of [['memo-3-pages.pdf', 'no fillable fields'], ['form-xfa.pdf', 'Adobe XFA form'], ['corrupted.pdf', 'damaged']]) {
    await page.goto('/__dev/fill-forms')
    await addFixtures(page, file)
    await expect(page.getByRole('alert')).toContainText(text)
    await expect(page.getByRole('button', { name: EDITABLE })).toHaveCount(0)
    expect(await scan(page), file).toEqual([])
  }
  await page.goto('/__dev/fill-forms')
  await addFixtures(page, 'form-xfa-hybrid.pdf')
  await expect(page.getByText(/saved copy keeps only the standard form/)).toBeVisible()
  await expect(page.getByRole('button', { name: EDITABLE })).toBeEnabled()
})

test('answers stay in memory only and are gone after leaving the tool', async ({ page }) => {
  await open(page)
  await list(page).getByLabel('Full name').fill('Ana Cruz')
  const stored = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, dbs: (await indexedDB.databases?.())?.length ?? 0 }))
  expect(stored).toEqual({ local: 0, session: 0, dbs: 0 })
  await page.getByRole('link', { name: 'All tools' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Fill forms' })).toHaveCount(0)
  await page.goBack()
  await addFixtures(page, 'form.pdf')
  await expect(list(page).getByLabel('Full name')).toHaveValue('')
})

test('keyboard only: fill, tick, choose and download', async ({ page, browserName }) => {
  await open(page)
  await list(page).getByLabel('Full name').focus()
  await page.keyboard.type('Ana Cruz')
  // WebKit follows macOS, where Tab skips tick boxes unless a system setting is on
  if (browserName !== 'webkit') {
    await page.keyboard.press('Tab')
    await expect(list(page).getByLabel('code')).toBeFocused()
  }
  await list(page).getByLabel('agree').focus()
  await page.keyboard.press('Space')
  await list(page).getByRole('radio', { name: 'F', exact: true }).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  await expect(list(page).getByRole('radio', { name: 'M', exact: true })).toBeChecked()
  const button = page.getByRole('button', { name: EDITABLE })
  await button.focus()
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  expect((await dl).suggestedFilename()).toBe('form_filled.pdf')
  await list(page).getByRole('button', { name: 'Clear sex' }).click()
  await expect(list(page).getByRole('radio', { name: 'M', exact: true })).not.toBeChecked()
})

for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 740 }]] as const) {
  test(`${name}: no WCAG A/AA violations, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page)
    await list(page).getByLabel('code').fill('1234567')
    await expect(page.getByRole('alert')).toBeVisible()
    expect(await scan(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
    await list(page).getByLabel('code').fill('AB-123')
    await list(page).getByLabel('Full name').fill('María Peña')
    await list(page).getByLabel('remarks').fill('Line one\nBudget ₱1,500')
    await list(page).getByLabel('region').selectOption('R5')
    expect(await onPage(page, 'region').locator('select').evaluate((el) => getComputedStyle(el).appearance), 'no built-in arrow over the text').toBe('none')
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
    expect(await scan(page)).toEqual([])
  })
}
