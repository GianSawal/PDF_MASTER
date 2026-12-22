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

export const SERVICE_INFO = { kinds: ['compress', 'shrink', 'ocr', 'office', 'protect', 'unlock', 'read-text', 'change-text'], max_file_bytes: 200 * 1024 * 1024, retention_hours: 24, worker: true }
type Step = { state: string; message?: string; progress?: number }
/** A pretend service. `steps`: answers to successive status requests; the last one repeats. Returns the calls made. */
export async function service(page: Page, { info = SERVICE_INFO as object | null, steps = [{ state: 'succeeded' }] as Step[], size = 100_000, refuse = '' } = {}) {
  const memo = fixture('memo-3-pages.pdf')
  const calls: string[] = []
  const pages: (string | undefined)[] = []
  const state = { info, steps, calls, /** The pages asked for in each upload. */ pages }
  const job = (s: Step) => ({ id: 'a1', message: '', input_size: size, output_size: memo.length, ...s })
  await page.route('**/api/v1/**', async (route) => {
    const r = route.request()
    const path = new URL(r.url()).pathname.replace('/api/v1/', '')
    if (path === 'info/') return state.info ? route.fulfill({ json: state.info }) : route.fulfill({ status: 500, body: 'proxy error' })
    if (r.method() === 'POST') {
      pages.push(/name="pages"\r\n\r\n([^\r]*)/.exec(r.postDataBuffer()?.toString('latin1') ?? '')?.[1])
      calls.push(`POST ${r.headers()['idempotency-key']?.length}`)
      return refuse ? route.fulfill({ status: 413, json: { error: { code: 'x', message: refuse } } }) : route.fulfill({ status: 201, json: job({ state: 'queued' }) })
    }
    if (r.method() === 'DELETE') {
      calls.push('DELETE')
      return route.fulfill({ json: job({ state: 'expired' }) })
    }
    if (path.endsWith('download/')) return route.fulfill({ body: memo, contentType: 'application/pdf' })
    return route.fulfill({ json: job(state.steps.length > 1 ? state.steps.shift()! : state.steps[0]) })
  })
  return state
}
