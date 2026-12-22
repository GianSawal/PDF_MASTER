import { useMemo } from 'react'
import { layoutText, type MarkArt } from '../lib/marks'

/**
 * Preview of a mark's content in its box (w × h points), filling the parent element.
 * Text is drawn from the font's own glyph outlines using the export layout, so it matches the PDF.
 */
export function MarkArtView({ art, w, h }: { art: MarkArt; w: number; h: number }) {
  if (art.kind === 'image') return <ImageArtView bytes={art.bytes} opacity={art.opacity} />
  return <TextArtView art={art} w={w} h={h} />
}

function ImageArtView({ bytes, opacity = 1 }: { bytes: Uint8Array; opacity?: number }) {
  // Data URL: nothing to revoke. ponytail: fine for signature-sized images; use an object URL if large images get slow.
  const src = useMemo(() => {
    let s = ''
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:image/${bytes[0] === 0x89 ? 'png' : 'jpeg'};base64,${btoa(s)}`
  }, [bytes])
  return <img src={src} alt="" draggable={false} className="block h-full w-full" style={{ opacity }} />
}

function TextArtView({ art, w, h }: { art: Extract<MarkArt, { kind: 'text' }>; w: number; h: number }) {
  const layout = useMemo(() => layoutText(art, w, h), [art, w, h])
  const fill = `rgb(${art.color.map((c) => Math.round(c * 255)).join(' ')})`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-full w-full overflow-visible" aria-hidden="true" opacity={art.opacity ?? 1}>
      {layout.frame > 0 && (
        <rect data-frame x={layout.frame / 2} y={layout.frame / 2} width={w - layout.frame} height={h - layout.frame} fill="none" stroke={fill} strokeWidth={layout.frame} />
      )}
      {layout.lines.map((line, i) => {
        let advance = 0
        return (
          <g key={i} data-text-line transform={`translate(${line.x} ${line.baseline}) scale(${line.unit} ${-line.unit})`} fill={fill}>
            {line.glyphs.map((g, j) => {
              const el = <path key={j} d={g.path} transform={`translate(${advance} 0)`} />
              advance += g.advance
              return el
            })}
          </g>
        )
      })}
    </svg>
  )
}
