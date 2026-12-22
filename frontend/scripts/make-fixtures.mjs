// Generates synthetic test PDFs into fixtures/. Run: npm run fixtures (Playwright also runs it before tests).
// Everything here is made up; no real documents are used.
//
//   mixed.pdf                    6 pages: A4/Letter, portrait/landscape, /Rotate 90, crop box offset
//   memo-3-pages.pdf             3 plain Letter pages, for merging
//   scanned.pdf                  2 image-only pages (no text layer), like a scanner produces
//   encrypted-password.pdf       AES-256 (R6), needs user password "secret" to open
//   encrypted-owner-only.pdf     AES-256 (R6), opens without a password but is encrypted
//   corrupted.pdf                PDF header followed by damaged structure
//   truncated.pdf                valid PDF cut off partway through
//   not-a-pdf.pdf                plain text with a .pdf name
//   marks-pages.pdf              9 pages for placing marks: A4 /Rotate 0/90/180/270, the same with a crop
//                                box offset, and Letter landscape
//   signed.pdf                   1 page with a filled signature field (synthetic: the field and signature
//                                dictionary are real PDF structures, the signature bytes are zeros)
//   form.pdf                     2 pages with every field type (see form-fixtures.mjs)
//   form-xfa.pdf, -hybrid.pdf    Adobe XFA form data, without and with ordinary fields
//   signature.png                240 x 80 transparent PNG: blue frame and stroke, red top-left block
//   signature.jpg                120 x 40 JPEG, same design on white (JPEG has no transparency)
//   signature-rotated.jpg        the same JPEG with EXIF Orientation 6, as phone cameras write it:
//                                shown rotated 90° clockwise (40 x 120, red block top right)
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { degrees, PDFDocument, PDFHexString, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib'
import { formPdf, xfaPdf } from './form-fixtures.mjs'

const OUT = fileURLToPath(new URL('../fixtures/', import.meta.url))
export const A4 = [595.28, 841.89]
export const LETTER = [612, 792]

async function mixed() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const add = (size, label) => {
    const page = doc.addPage(size)
    page.drawText(label, { x: 60, y: page.getHeight() - 100, size: 24, font })
    page.drawRectangle({ x: 20, y: 20, width: page.getWidth() - 40, height: page.getHeight() - 40, borderColor: rgb(0.1, 0.5, 0.45), borderWidth: 2 })
    return page
  }
  add(A4, '1 - A4 portrait')
  add(LETTER, '2 - Letter portrait')
  add([A4[1], A4[0]], '3 - A4 landscape')
  add([LETTER[1], LETTER[0]], '4 - Letter landscape')
  add(A4, '5 - A4, /Rotate 90').setRotation(degrees(90))
  const cropped = add(A4, '6 - crop box offset')
  cropped.drawText('Visible inside crop box', { x: 80, y: 300, size: 18, font })
  cropped.setCropBox(50, 60, 400, 500)
  doc.setTitle('Mixed page sizes (synthetic)')
  return doc.save()
}

async function memo() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.TimesRoman)
  for (let i = 1; i <= 3; i++) {
    doc.addPage(LETTER).drawText(`MEMORANDUM 2026-000 (synthetic) - page ${i} of 3`, { x: 60, y: 720, size: 16, font })
  }
  return doc.save()
}

/** Minimal 8-bit grayscale PNG encoder. */
export function png(width, height, pixel) {
  const raw = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0 // filter: none
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = pixel(x, y)
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // grayscale
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** Minimal 8-bit RGBA PNG encoder; `pixel` returns [r, g, b, a]. */
export function pngRgba(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), row + 1 + x * 4)
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const BLUE = [30, 64, 175, 255]
const RED = [220, 38, 38, 255]
const CLEAR = [0, 0, 0, 0]

/** Transparent signature image whose ink reaches every edge (frame), with a red block marking its top-left corner. */
function signaturePng() {
  const [w, h] = [240, 80]
  return pngRgba(w, h, (x, y) => {
    if (x < 48 && y < 24) return RED
    if (x < 6 || y < 6 || x >= w - 6 || y >= h - 6) return BLUE
    if (y >= 36 && y < 44 && x >= 60 && x < 220) return BLUE
    return CLEAR
  })
}

/** 120 × 40 JPEG made once by a browser canvas (Node has no JPEG encoder): blue frame and line, red top-left block, white paper. */
const SIGNATURE_JPG = Buffer.from(
  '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',
  'base64',
)

/** Inserts an EXIF APP1 segment with the given Orientation right after the JPEG's SOI marker. */
export function withExifOrientation(jpeg, orientation) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0])
  const data = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const len = Buffer.alloc(2)
  len.writeUInt16BE(data.length + 2)
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, data, jpeg.subarray(2)])
}

/** Pages to place marks on: every /Rotate, with and without a crop box offset, and a different page size. */
async function marksPages() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const cases = [
    ...[0, 90, 180, 270].map((r) => ({ size: A4, rotate: r })),
    ...[0, 90, 180, 270].map((r) => ({ size: A4, rotate: r, crop: [50, 60, 400, 500] })),
    { size: [LETTER[1], LETTER[0]], rotate: 0 },
  ]
  cases.forEach((c, i) => {
    const page = doc.addPage(c.size)
    const label = `${i + 1} - ${c.size === A4 ? 'A4' : 'Letter landscape'}, /Rotate ${c.rotate}${c.crop ? ', crop box offset' : ''}`
    // Black text only, so tests can find marks by colour.
    page.drawText(label, { x: 70, y: 480, size: 14, font, color: rgb(0, 0, 0) })
    page.setRotation(degrees(c.rotate))
    if (c.crop) page.setCropBox(...c.crop)
  })
  doc.setTitle('Mark placement pages (synthetic)')
  return doc.save()
}

/** One page with a signed signature field, so tools can warn that changes break the signature. */
async function signed() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage(A4)
  page.drawText('Synthetic signed memo (the signature bytes are zeros, not a real signature)', { x: 50, y: 760, size: 11, font })
  const ctx = doc.context
  const sig = ctx.register(
    ctx.obj({
      Type: 'Sig',
      Filter: 'Adobe.PPKLite',
      SubFilter: 'adbe.pkcs7.detached',
      ByteRange: [0, 0, 0, 0],
      Contents: PDFHexString.of('00'.repeat(1024)),
      Name: PDFString.of('Synthetic Signer'),
      M: PDFString.of("D:20261215154500+08'00'"),
    }),
  )
  const widget = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Signature1'), V: sig, Rect: [0, 0, 0, 0], F: 132, P: page.ref }))
  page.node.set(PDFName.of('Annots'), ctx.obj([widget]))
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [widget], SigFlags: 3 }))
  return doc.save()
}

async function scanned() {
  const doc = await PDFDocument.create()
  for (let p = 0; p < 2; p++) {
    // Off-white paper with dark "text lines" and light noise, at ~100 dpi.
    const [w, h] = [827, 1169]
    let seed = 7 + p
    const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 24)
    const image = await doc.embedPng(
      png(w, h, (x, y) => {
        const line = y > 150 && y < 1050 && (y - 150) % 40 < 12 && x > 90 && x < 740 - ((y * 7 + p * 50) % 180)
        return (line ? 40 : 238) - noise()
      }),
    )
    const page = doc.addPage(A4)
    page.drawImage(image, { x: 0, y: 0, width: A4[0], height: A4[1] })
  }
  return doc.save()
}

// --- AES-256 encryption (Standard security handler, V5/R6, ISO 32000-2 §7.6.4) ---

const aes = (bits, mode, key, iv, data, pad = false) => {
  const c = createCipheriv(`aes-${bits}-${mode}`, key, iv)
  c.setAutoPadding(pad)
  return Buffer.concat([c.update(data), c.final()])
}

/** Algorithm 2.B: the R6 password hash. */
function hash2B(password, salt, udata = Buffer.alloc(0)) {
  let k = createHash('sha256').update(Buffer.concat([password, salt, udata])).digest()
  for (let i = 0; ; i++) {
    const k1 = Buffer.concat(Array(64).fill(Buffer.concat([password, k, udata])))
    const e = aes(128, 'cbc', k.subarray(0, 16), k.subarray(16, 32), k1)
    let sum = 0
    for (let j = 0; j < 16; j++) sum += e[j]
    k = createHash(['sha256', 'sha384', 'sha512'][sum % 3]).update(e).digest()
    if (i >= 63 && e[e.length - 1] <= i - 31) break
  }
  return k.subarray(0, 32)
}

/** Builds a small encrypted PDF by hand, since pdf-lib cannot write encryption. */
export function encryptedPdf(userPassword, ownerPassword, text) {
  const user = Buffer.from(userPassword, 'utf8')
  const owner = Buffer.from(ownerPassword, 'utf8')
  const fileKey = randomBytes(32)
  const permissions = -3904 // print + copy allowed; modifying restricted (any value works for tests)
  const zeroIv = Buffer.alloc(16)

  const [uvs, uks] = [randomBytes(8), randomBytes(8)]
  const U = Buffer.concat([hash2B(user, uvs), uvs, uks])
  const UE = aes(256, 'cbc', hash2B(user, uks), zeroIv, fileKey)
  const [ovs, oks] = [randomBytes(8), randomBytes(8)]
  const O = Buffer.concat([hash2B(owner, ovs, U), ovs, oks])
  const OE = aes(256, 'cbc', hash2B(owner, oks, U), zeroIv, fileKey)
  const perms = Buffer.alloc(16)
  perms.writeInt32LE(permissions, 0)
  perms.fill(0xff, 4, 8)
  Buffer.from('Tadb').copy(perms, 8)
  randomBytes(4).copy(perms, 12)
  const Perms = aes(256, 'ecb', fileKey, null, perms)

  const encryptStream = (data) => {
    const iv = randomBytes(16)
    return Buffer.concat([iv, aes(256, 'cbc', fileKey, iv, data, true)])
  }
  const hex = (b) => `<${b.toString('hex')}>`
  const content = encryptStream(Buffer.from(`BT /F1 24 Tf 72 720 Td (${text}) Tj ET`, 'latin1'))
  const id = randomBytes(16)

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 5 /R 6 /Length 256 /P ${permissions} /EncryptMetadata true` +
      ` /CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF` +
      ` /O ${hex(O)} /U ${hex(U)} /OE ${hex(OE)} /UE ${hex(UE)} /Perms ${hex(Perms)} >>`,
  ]
  const parts = [Buffer.from('%PDF-2.0\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  const offsets = []
  let pos = parts[0].length
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body), Buffer.from('\nendobj\n')])
    offsets.push(pos)
    parts.push(chunk)
    pos += chunk.length
  })
  const xref =
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [${hex(id)} ${hex(id)}] >>\nstartxref\n${pos}\n%%EOF\n`
  parts.push(Buffer.from(xref))
  return Buffer.concat(parts)
}

export default async function makeFixtures() {
  mkdirSync(OUT, { recursive: true })
  const good = await mixed()
  const files = {
    'mixed.pdf': good,
    'memo-3-pages.pdf': await memo(),
    'scanned.pdf': await scanned(),
    'encrypted-password.pdf': encryptedPdf('secret', 'owner-secret', 'Encrypted fixture text'),
    'encrypted-owner-only.pdf': encryptedPdf('', 'owner-secret', 'Owner-only fixture text'),
    // Header and first object intact; cross-reference table and remaining objects replaced with junk.
    'corrupted.pdf': Buffer.concat([Buffer.from(good.subarray(0, 200)), Buffer.from('\n9 0 obj << /Kids [ 99 0 R >> broken\n'.repeat(20))]),
    'truncated.pdf': Buffer.from(good.subarray(0, Math.floor(good.length * 0.5))),
    'not-a-pdf.pdf': Buffer.from('These are meeting notes saved as text, not a PDF.\n'),
    'marks-pages.pdf': await marksPages(),
    'signed.pdf': await signed(),
    'form.pdf': await formPdf(),
    'form-xfa.pdf': await xfaPdf(false),
    'form-xfa-hybrid.pdf': await xfaPdf(true),
    'signature.png': signaturePng(),
    'signature.jpg': SIGNATURE_JPG,
    'signature-rotated.jpg': withExifOrientation(SIGNATURE_JPG, 6),
  }
  for (const [name, data] of Object.entries(files)) writeFileSync(OUT + name, data)
  return Object.keys(files)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`Wrote ${(await makeFixtures()).join(', ')} to ${OUT}`)
}
