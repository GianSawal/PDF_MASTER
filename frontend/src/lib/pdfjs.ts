import * as pdfjs from 'pdfjs-dist'
// Bundled locally by Vite; no CDN.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const assets = `${import.meta.env.BASE_URL}pdfjs/` // copied by scripts/copy-pdfjs-assets.mjs

/** Opens a copy of the bytes: pdf.js transfers its buffer to the worker, and the source must stay intact. */
export function openPdf(bytes: Uint8Array) {
  return pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
    enableXfa: false,
  })
}

export { pdfjs }
