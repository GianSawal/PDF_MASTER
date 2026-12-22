import { useEffect, useState } from 'react'
import { geometryOf, type PageGeometry } from './geometry'
import type { PdfSource } from './loadPdf'

/** Crop box and rotation of every page; null while loading. */
export function useGeometries({ pdf, pageCount }: PdfSource) {
  const [geoms, setGeoms] = useState<PageGeometry[] | null>(null)
  useEffect(() => {
    let live = true
    Promise.all(Array.from({ length: pageCount }, (_, i) => pdf.getPage(i + 1).then((p) => geometryOf(p.view, p.rotate)))).then((g) => live && setGeoms(g))
    return () => {
      live = false
    }
  }, [pdf, pageCount])
  return geoms
}
