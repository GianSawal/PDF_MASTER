import { useEffect, useRef, type PointerEvent } from 'react'
import { addPoint, type Stroke } from '../../lib/signature'
import { drawStrokes } from '../../lib/signatureImage'

type Props = {
  strokes: Stroke[]
  onChange: (strokes: Stroke[]) => void
  color: string
}

const HEIGHT = 160

/** Signature pad: mouse, pen and touch. Strokes are in CSS px of the pad; the parent owns them. */
export function DrawPad({ strokes, onChange, color }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const active = useRef<{ pointerId: number; stroke: Stroke } | null>(null)

  // Redraw on every change, at the device pixel ratio so lines are sharp.
  const paint = (all: Stroke[]) => {
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(HEIGHT * dpr)) [c.width, c.height] = [Math.round(w * dpr), Math.round(HEIGHT * dpr)]
    const ctx = c.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, HEIGHT)
    drawStrokes(ctx, all, color)
  }
  useEffect(() => {
    paint(active.current ? [...strokes, active.current.stroke] : strokes)
  })
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const ro = new ResizeObserver(() => paint(strokes))
    ro.observe(c)
    return () => ro.disconnect()
  })

  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (active.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    active.current = { pointerId: e.pointerId, stroke: [at(e)] }
    paint([...strokes, active.current.stroke])
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || a.pointerId !== e.pointerId) return
    // Coalesced events give every sample the device reported, for smoother fast strokes.
    const samples = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const s of samples.length ? samples : [e.nativeEvent]) a.stroke = addPoint(a.stroke, at(s))
    paint([...strokes, a.stroke])
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    const a = active.current
    if (!a || a.pointerId !== e.pointerId) return
    active.current = null
    onChange([...strokes, addPoint(a.stroke, at(e))])
  }

  return (
    <div className="relative rounded-lg border border-slate-300 bg-white">
      {/* Signing line, as a guide only: it is not part of the signature image. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 bottom-10 border-b border-slate-300" />
      <canvas
        ref={canvas}
        data-testid="draw-pad"
        role="img"
        aria-label={strokes.length ? `Signature drawing, ${strokes.length} ${strokes.length === 1 ? 'stroke' : 'strokes'}` : 'Signature drawing pad, empty'}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        style={{ height: HEIGHT }}
        className="relative block w-full cursor-crosshair touch-none"
      />
    </div>
  )
}
