// Office to PDF (Phase 5, Step 4). Most tests simulate the local service; "real service" needs it running, with LibreOffice.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { download, inspect, SERVICE_INFO, service } from './helpers'

const ACTION = 'Convert and download'

/** A small Word file */
function docx(text: string) {
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`),
  }))
}
const add = (page: Page, name: string, buffer = docx('x')) => page.locator('input[type=file]').setInputFiles({ name, mimeType: '', buffer })

const scan = async (page: Page) => {
  await page.waitForFunction(() => getComputedStyle(document.querySelector('main')!).opacity === '1')
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)
}

test('explains limits first, converts, shows the warning, deletes the copy', async ({ page }) => {
  const { calls } = await service(page, { steps: [{ state: 'running' }, { state: 'succeeded', message: 'Converted to 3 pages. Check before sharing: this document has tracked changes.' }] })
  await page.goto('/office-to-pdf')
  await add(page, 'Memo v1.2 ñ.docx')
  await expect(page.getByText(/copied to the service on this computer, not to the internet/)).toBeVisible()
  await expect(page.getByText(/including deleted text/)).toBeVisible()
  expect(calls).toEqual([])
  expect((await download(page, ACTION)).name).toBe('Memo v1.2 ñ.pdf')
  await expect(page.getByText(/has tracked changes/).first()).toBeVisible()
  await expect.poll(() => calls).toEqual(['POST 36', 'DELETE'])
})

test('other files are refused before anything is sent; a good file works after', async ({ page }) => {
  const { calls } = await service(page)
  await page.goto('/office-to-pdf')
  for (const [name, text] of [['old.doc', 'older Office format'], ['macro.xlsm', 'can contain macros'], ['a.pdf', "isn't a Word"]]) {
    await add(page, name)
    await expect(page.getByRole('alert')).toContainText(text)
    await page.getByRole('button', { name: 'Remove' }).click()
  }
  expect(calls).toEqual([])
  await add(page, 'good.pptx')
  await download(page, ACTION)
})

test('not installed, then a file the service refuses, then cancel', async ({ page }) => {
  const s = await service(page, { info: { ...SERVICE_INFO, kinds: ['compress'] } })
  await page.goto('/office-to-pdf')
  await expect(page.getByRole('alert')).toContainText('LibreOffice')
  s.info = SERVICE_INFO
  s.steps = [{ state: 'failed', message: 'This file contains macros.' }]
  await page.getByRole('button', { name: 'Check again' }).click()
  await add(page, 'a.xlsx')
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByRole('alert')).toContainText('contains macros')
  s.steps = [{ state: 'running' }]
  s.calls.length = 0
  await page.getByRole('button', { name: ACTION }).click()
  await expect(page.getByText(/^Converting…/)).toBeVisible()
  await page.getByRole('button', { name: 'Choose a different file' }).click()
  await expect.poll(() => s.calls).toContain('DELETE')
})

test('keyboard only; accessible; phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await service(page)
  await page.goto('/office-to-pdf')
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible()
  expect(await scan(page)).toEqual([])
  await add(page, 'A very long file name for a regional quarterly accomplishment report.docx')
  await page.getByRole('button', { name: ACTION }).focus()
  const dl = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  await dl
  expect(await scan(page)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: test.info().outputPath('phone.png'), fullPage: true })
})

test('real service: a Word file becomes a PDF, then nothing is left on it', async ({ page, request }) => {
  const info = await request.get('/api/v1/info/').then((r) => (r.ok() ? r.json() : null), () => null)
  test.skip(!info?.kinds.includes('office'), 'the local service or LibreOffice is not available')
  test.setTimeout(180_000) // waits behind other jobs, on a busy computer
  await page.goto('/office-to-pdf')
  await add(page, 'Memo ñ ₱.docx', docx('Para kay Gng. Peña, ₱12,500.00'))
  const dl = page.waitForEvent('download', { timeout: 150_000 })
  await page.getByRole('button', { name: ACTION }).click()
  const d = await dl
  expect(d.suggestedFilename()).toBe('Memo ñ ₱.pdf')
  const pages = await inspect(new Uint8Array(await (await import('node:fs/promises')).readFile(await d.path())))
  expect(pages.map((p) => p.text.replace(/\s+/g, ' ').trim())).toEqual(['Para kay Gng. Peña, ₱12,500.00'])
  await expect(page.getByText('Converted to 1 page.').first()).toBeVisible()
  const jobs = () => page.evaluate(async () => (await (await fetch('/api/v1/jobs/')).json()).map((j: { state: string; input_name: string }) => [j.state, j.input_name]))
  await expect.poll(jobs).toEqual([['expired', '']])
})
