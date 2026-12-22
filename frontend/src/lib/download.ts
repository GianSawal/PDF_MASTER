import { zipSync } from 'fflate'
import { uniqueNames } from './names'

export function download(data: Uint8Array | Blob, name: string, type = 'application/pdf') {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type })
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** PDFs are already compressed, so entries are stored (level 0) for speed. */
export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const names = uniqueNames(files.map((f) => f.name))
  return zipSync(Object.fromEntries(files.map((f, i) => [names[i], [f.data, { level: 0 }]])))
}
