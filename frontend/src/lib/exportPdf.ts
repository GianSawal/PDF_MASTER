import { PDFDocument, PDFPage, degrees } from 'pdf-lib'
import { normalizeRotation, type PageRef } from './pages'

/**
 * Builds a new PDF from original pages, in the given order. Pages are copied, not re-rendered,
 * so size, crop box, text and vector content are preserved. Source bytes are not modified.
 */
export async function buildPdf(
  pages: PageRef[],
  sources: Map<string, Uint8Array>,
  /** Pass the same map across calls to parse each source once (e.g. splitting into many files). */
  parsed = new Map<string, PDFDocument>(),
): Promise<Uint8Array> {
  if (!pages.length) throw new Error('Choose at least one page to export.')
  const out = await PDFDocument.create()

  // Copy each needed source page once per source (one copier shares fonts/images between pages).
  const copied = new Map<string, PDFPage>() // key: sourceId:index
  for (const sourceId of new Set(pages.map((p) => p.sourceId))) {
    const bytes = sources.get(sourceId)
    if (!bytes) throw new Error('A source file is missing. Add it again and retry.')
    let src = parsed.get(sourceId)
    if (!src) parsed.set(sourceId, (src = await PDFDocument.load(bytes, { updateMetadata: false })))
    const indices = [...new Set(pages.filter((p) => p.sourceId === sourceId).map((p) => p.index))]
    const result = await out.copyPages(src, indices)
    indices.forEach((index, i) => copied.set(`${sourceId}:${index}`, result[i]))
  }

  const used = new Set<string>()
  for (const ref of pages) {
    const key = `${ref.sourceId}:${ref.index}`
    let page = copied.get(key)!
    if (used.has(key)) {
      // Duplicate: shallow-clone the page dict so it can be rotated independently; resources stay shared.
      const node = page.node.clone(out.context)
      page = PDFPage.of(node, out.context.register(node), out)
    }
    used.add(key)
    page.setRotation(degrees(normalizeRotation(page.getRotation().angle + ref.rotation)))
    out.addPage(page)
  }

  const bytes = await out.save()
  // Verify by reopening before handing the file to the user.
  const check = await PDFDocument.load(bytes, { updateMetadata: false })
  if (check.getPageCount() !== pages.length) throw new Error('The new PDF failed a final check. Try again.')
  return bytes
}
