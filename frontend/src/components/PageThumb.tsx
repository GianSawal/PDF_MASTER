import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { renderPage } from '../lib/render'

type Props = { pdf: PDFDocumentProxy; index: number; rotation?: number; size?: number; label?: string }

/** Lazily renders a page when it scrolls into view. Fits within a size×size box. */
export function PageThumb({ pdf, index, rotation = 0, size = 120, label }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && setVisible(true), { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    const ac = new AbortController()
    renderPage(pdf, index, rotation, { width: size, height: size }, ac.signal)
      .then((canvas) => canvas && box.current?.replaceChildren(canvas))
      .catch(() => setFailed(true))
    return () => ac.abort()
  }, [visible, pdf, index, rotation, size])

  return (
    <div
      ref={box}
      // label="" marks the thumbnail as decorative (its button carries the name).
      role={label === '' ? undefined : 'img'}
      aria-label={label === '' ? undefined : (label ?? `Page ${index + 1}`)}
      aria-hidden={label === '' || undefined}
      style={{ width: size, height: size }}
      // pointer-events-none: the placeholder is swapped for a canvas when rendering finishes; if that happens
      // between mousedown and mouseup, Firefox drops the click. Clicks go to the enclosing button instead.
      className="pointer-events-none flex items-center justify-center [&>canvas]:bg-white [&>canvas]:shadow-sm [&>canvas]:ring-1 [&>canvas]:ring-slate-200"
    >
      {failed ? (
        <span className="text-xs text-red-700">Preview unavailable</span>
      ) : (
        <span className="h-4/5 w-3/5 animate-pulse rounded-sm bg-slate-200" />
      )}
    </div>
  )
}
