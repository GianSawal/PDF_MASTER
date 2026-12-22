import { PDFDict, PDFDocument, PDFName, PDFSignature } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { openPdf, pdfjs } from './pdfjs'

export const MAX_FILE_MB = 200

export type LoadErrorCode = 'not-pdf' | 'too-large' | 'encrypted' | 'corrupt' | 'empty'

export class PdfLoadError extends Error {
  code: LoadErrorCode
  constructor(code: LoadErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export type PdfSource = {
  id: string
  name: string
  size: number
  /** Original file bytes. Never mutated; export reads from these. */
  bytes: Uint8Array
  pageCount: number
  /** pdf.js handle for rendering. Call pdf.loadingTask.destroy() when the source is removed. */
  pdf: PDFDocumentProxy
  /** Features that page tools do not carry over, shown to the user before export. */
  notes: string[]
  /** What the file has, for tools that word their own notes (see markNotes). */
  features: { signed: boolean; forms: boolean; bookmarks: boolean; /** Has Adobe XFA form data. */ xfa: boolean }
}

const MESSAGES: Record<LoadErrorCode, string> = {
  'not-pdf': "This file isn't a PDF. Choose a file that ends in .pdf.",
  'too-large': `This file is larger than the ${MAX_FILE_MB} MB limit. Split or compress it first.`,
  encrypted: 'This PDF is password-protected. Remove the password in the app that created it, then add it again.',
  corrupt: "This PDF is damaged and can't be read. Try saving or exporting it again from the original app.",
  empty: 'This PDF has no pages.',
}

// pdf-lib's EncryptedPDFError is compiled to ES5, so `instanceof` doesn't work on it; match its message.
const isEncryptedError = (e: unknown) => e instanceof Error && /is encrypted/.test(e.message)

const fail = (code: LoadErrorCode) => new PdfLoadError(code, MESSAGES[code])

function looksLikePdf(bytes: Uint8Array) {
  // The header may follow a little junk; readers accept it within the first 1 KB.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  return head.includes('%PDF-')
}

export async function loadPdf(file: File, maxBytes = MAX_FILE_MB * 1024 * 1024): Promise<PdfSource> {
  if (file.size > maxBytes) throw fail('too-large')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!looksLikePdf(bytes)) throw fail('not-pdf')

  let pdf: PDFDocumentProxy
  try {
    pdf = await openPdf(bytes).promise
  } catch (e) {
    throw e instanceof pdfjs.PasswordException ? fail('encrypted') : fail('corrupt')
  }

  // Parse with pdf-lib too, so a file that can't be exported fails here, next to the file, not at download.
  // ponytail: runs on the main thread; move to a worker if large files freeze the UI.
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    await pdf.loadingTask.destroy()
    throw isEncryptedError(e) ? fail('encrypted') : fail('corrupt')
  }

  if (pdf.numPages === 0 || doc.getPageCount() === 0) {
    await pdf.loadingTask.destroy()
    throw fail('empty')
  }

  // Before getForm(), which deletes XFA data from the parsed copy.
  const xfa = !!doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.has(PDFName.of('XFA'))
  const fields = doc.getForm().getFields()
  const features = {
    signed: fields.some((f) => f instanceof PDFSignature),
    forms: fields.some((f) => !(f instanceof PDFSignature)),
    bookmarks: !!(await pdf.getOutline())?.length,
    xfa,
  }
  const notes: string[] = []
  if (features.signed) notes.push('Digitally signed. The new file will not carry the signature.')
  if (features.forms) notes.push('Has form fields. Their current contents stay visible but may not stay fillable.')
  if (features.bookmarks) notes.push('Has bookmarks. They are not kept in the new file.')

  return { id: crypto.randomUUID(), name: file.name, size: file.size, bytes, pageCount: pdf.numPages, pdf, notes, features }
}
