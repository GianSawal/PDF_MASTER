import { rectToView, viewSize, type MarkRect, type PageGeometry } from '../lib/geometry'
import type { MarkArt } from '../lib/marks'
import { MarkArtView } from './MarkArtView'

/** A mark on the displayed page (PdfViewer's overlay), from the same rectangle the export uses. */
export function MarkOverlay({ g, art, rect, angle = 0 }: { g: PageGeometry; art: MarkArt; rect: MarkRect; /** Degrees counter-clockwise. */ angle?: number }) {
  const v = rectToView(g, 1, rect)
  const page = viewSize(g, 1)
  const pct = (a: number, of: number) => `${(a / of) * 100}%`
  return (
    <div
      data-overlay-mark
      className="absolute"
      // CSS turns clockwise.
      style={{ left: pct(v.left, page.width), top: pct(v.top, page.height), width: pct(v.width, page.width), height: pct(v.height, page.height), transform: angle ? `rotate(${-angle}deg)` : undefined }}
    >
      <MarkArtView art={art} w={rect.w} h={rect.h} />
    </div>
  )
}
