// Copies pdf.js runtime data into public/ so it is served locally (no CDN).
import { cpSync, rmSync } from 'node:fs'

const dest = 'public/pdfjs'
rmSync(dest, { recursive: true, force: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `${dest}/${dir}`, { recursive: true })
}
