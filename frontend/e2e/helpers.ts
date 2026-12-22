import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

export const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url))

export async function addFixtures(page: Page, ...names: string[]) {
  await page.locator('input[type=file]').setInputFiles(names.map((name) => ({ name, mimeType: 'application/pdf', buffer: fixture(name) })))
}

export async function addBytes(page: Page, name: string, buffer: Uint8Array) {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(buffer) })
}

/**
 * Records any request that could carry document data off the device:
 * anything that isn't a GET to the local app (blob: and data: URLs stay in the browser).
 */
export function watchNetwork(page: Page) {
  const offending: string[] = []
  page.on('request', (r) => {
    const url = r.url()
    const local = /^(http:\/\/localhost:\d+\/|blob:|data:)/.test(url) // dev server or preview
    if (r.method() !== 'GET' || !local || /\.pdf\b/i.test(url)) offending.push(`${r.method()} ${url}`)
  })
  return offending
}

export async function download(page: Page, button: RegExp | string) {
  const dl = page.waitForEvent('download')
  await page.getByRole('button', { name: button }).click()
  const d = await dl
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile((await d.path())!)) }
}

export type PageInfo = { box: string; rotate: number; text: string }

/** Reads a PDF with pdf.js (independent of pdf-lib, which wrote it): crop box, rotation, and text. */
export async function inspect(bytes: Uint8Array): Promise<PageInfo[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const pages: PageInfo[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i)
    const text = (await p.getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' ')
    pages.push({ box: p.view.map(Math.round).join(','), rotate: p.rotate, text })
  }
  await doc.loadingTask.destroy()
  return pages
}

/**
 * Unreleased tools are routed (/__dev/<slug>) on the dev server, or in a production build made with
 * `npm run build:preview-tools` — run those tests against it with PREVIEW_TOOLS=1 and BASE_URL set.
 */
export const previewToolsAvailable = !process.env.BASE_URL || !!process.env.PREVIEW_TOOLS

export const expectNoUploads = (offending: string[]) => expect(offending, 'requests that could carry document data').toEqual([])
