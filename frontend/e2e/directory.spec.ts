import { expect, test } from '@playwright/test'

test('directory lists every released tool and search filters them', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Edit & Sign' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Convert' })).toBeVisible()
  for (const name of ['Merge PDFs', 'Split PDF', 'Organize pages', 'Add signature', 'Add stamp', 'Add watermark', 'Page numbers', 'Images to PDF', 'PDF to images', 'Compare PDFs', 'Fill forms', 'Compress PDF', 'Make scans searchable', 'Office to PDF', 'Protect PDF', 'Unlock PDF', 'Edit text']) {
    await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'Optimize & Secure' })).toBeVisible()

  await page.getByLabel('Find a tool').fill('rotate')
  await expect(page.getByRole('link', { name: /Organize pages/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Merge PDFs/ })).toHaveCount(0)

  await page.getByLabel('Find a tool').fill('received')
  await expect(page.getByRole('link', { name: /Add stamp/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Add signature/ })).toHaveCount(0)

  await page.getByLabel('Find a tool').fill('nothing-matches')
  await expect(page.getByText(/No tools match/)).toBeVisible()
})

for (const [slug, name] of [['merge', 'Merge PDFs'], ['split', 'Split PDF'], ['organize', 'Organize pages'], ['sign', 'Add signature'], ['stamp', 'Add stamp'], ['watermark', 'Add watermark'], ['page-numbers', 'Page numbers'], ['images-to-pdf', 'Images to PDF'], ['pdf-to-images', 'PDF to images'], ['compare', 'Compare PDFs'], ['fill-forms', 'Fill forms'], ['compress', 'Compress PDF'], ['ocr', 'Make scans searchable'], ['office-to-pdf', 'Office to PDF'], ['protect', 'Protect PDF'], ['unlock', 'Unlock PDF'], ['edit-text', 'Edit text']]) {
  test(`/${slug} has a direct URL`, async ({ page }) => {
    await page.goto(`/${slug}`)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(page.getByText('Processed on this device')).toBeVisible()
    await expect(page).toHaveTitle(`${name} · Office PDF Toolkit`)
  })
}

test('unknown route shows not found', async ({ page }) => {
  await page.goto('/no-such-tool')
  await expect(page.getByRole('heading', { name: 'Tool not found' })).toBeVisible()
})

test('directory works on a phone-sized screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/')
  await page.getByRole('link', { name: /Split PDF/ }).click()
  await expect(page).toHaveURL(/\/split$/)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
})
