/**
 * The one transform between PDF page coordinates and the on-screen page view.
 *
 * PDF space: user units (1/72 in), origin bottom-left, y up. The visible area is the crop box.
 * View space: CSS pixels, origin top-left of the displayed (rotated) page, y down.
 *   It matches pdf.js `page.getViewport({ scale, rotation })` with no offset.
 *   Device pixel ratio only affects the canvas backing store (see render.ts), never these coordinates:
 *   pointer events and the overlay are both in CSS pixels.
 *
 * A mark is stored as its centre in PDF space plus its size as the viewer sees it (upright on screen).
 * On a page rotated 90/270 the mark's footprint in PDF space is therefore h × w, and export draws it
 * rotated by the page rotation so it appears upright.
 */

import { normalizeRotation, type Rotation } from './pages'

export type { Rotation }

/** Crop box corners in PDF space (x0 < x1, y0 < y1). */
export type Box = { x0: number; y0: number; x1: number; y1: number }

export type PageGeometry = { box: Box; rotation: Rotation }

export type Point = { x: number; y: number }

/** Mark placement: centre in PDF space; w/h in PDF units, upright as viewed. */
export type MarkRect = { cx: number; cy: number; w: number; h: number }

/** Axis-aligned rectangle in view space (CSS px). */
export type ViewRect = { left: number; top: number; width: number; height: number }

/** From pdf.js: `page.view` is [x0, y0, x1, y1] of the visible box, `page.rotate` the effective /Rotate. */
export function geometryOf(view: number[], rotate: number): PageGeometry {
  const [ax, ay, bx, by] = view
  return {
    box: { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) },
    rotation: normalizeRotation(rotate),
  }
}

const turned = (g: PageGeometry) => g.rotation === 90 || g.rotation === 270

/** Unrotated page size in PDF units. */
export const pageSize = (g: PageGeometry) => ({ width: g.box.x1 - g.box.x0, height: g.box.y1 - g.box.y0 })

/** Size of the displayed page in CSS px. */
export function viewSize(g: PageGeometry, scale: number) {
  const { width, height } = pageSize(g)
  return turned(g) ? { width: height * scale, height: width * scale } : { width: width * scale, height: height * scale }
}

export function toView(g: PageGeometry, scale: number, p: Point): Point {
  const { width: W, height: H } = pageSize(g)
  const u = p.x - g.box.x0 // from left edge of the unrotated page
  const v = g.box.y1 - p.y // from top edge of the unrotated page
  switch (g.rotation) {
    case 0: return { x: u * scale, y: v * scale }
    case 90: return { x: (H - v) * scale, y: u * scale }
    case 180: return { x: (W - u) * scale, y: (H - v) * scale }
    case 270: return { x: v * scale, y: (W - u) * scale }
  }
}

export function fromView(g: PageGeometry, scale: number, p: Point): Point {
  const { width: W, height: H } = pageSize(g)
  const [a, b] = [p.x / scale, p.y / scale]
  let u: number, v: number
  switch (g.rotation) {
    case 0: [u, v] = [a, b]; break
    case 90: [u, v] = [b, H - a]; break
    case 180: [u, v] = [W - a, H - b]; break
    case 270: [u, v] = [W - b, a]; break
  }
  return { x: g.box.x0 + u, y: g.box.y1 - v }
}

export function rectToView(g: PageGeometry, scale: number, r: MarkRect): ViewRect {
  const c = toView(g, scale, { x: r.cx, y: r.cy })
  const [width, height] = [r.w * scale, r.h * scale]
  return { left: c.x - width / 2, top: c.y - height / 2, width, height }
}

export function rectFromView(g: PageGeometry, scale: number, v: ViewRect): MarkRect {
  const c = fromView(g, scale, { x: v.left + v.width / 2, y: v.top + v.height / 2 })
  return { cx: c.x, cy: c.y, w: v.width / scale, h: v.height / scale }
}

/** The area a mark covers in PDF space (swapped dimensions on 90/270 pages). */
export function footprint(g: PageGeometry, r: MarkRect) {
  const [fw, fh] = turned(g) ? [r.h, r.w] : [r.w, r.h]
  return { x: r.cx - fw / 2, y: r.cy - fh / 2, width: fw, height: fh }
}

/** Keeps a mark fully on the visible page: shrinks it (keeping its aspect ratio) if too big, then moves it inside. */
export function clampRect(g: PageGeometry, r: MarkRect): MarkRect {
  const page = viewSize(g, 1) // upright size, same orientation as w/h
  const fit = Math.min(1, page.width / r.w, page.height / r.h)
  const [w, h] = [r.w * fit, r.h * fit]
  const [hx, hy] = turned(g) ? [h / 2, w / 2] : [w / 2, h / 2]
  const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi)
  return { cx: clamp(r.cx, g.box.x0 + hx, g.box.x1 - hx), cy: clamp(r.cy, g.box.y0 + hy, g.box.y1 - hy), w, h }
}

/**
 * The same spot on another page: the mark keeps its size, and its centre keeps its position as a
 * fraction of the displayed page (so "bottom right" stays bottom right on pages of other sizes or
 * rotations). Clamped to the target page.
 */
export function samePlaceOn(from: PageGeometry, r: MarkRect, to: PageGeometry): MarkRect {
  const a = viewSize(from, 1)
  const b = viewSize(to, 1)
  const v = rectToView(from, 1, r)
  const fx = (v.left + v.width / 2) / a.width
  const fy = (v.top + v.height / 2) / a.height
  const c = fromView(to, 1, { x: fx * b.width, y: fy * b.height })
  return clampRect(to, { cx: c.x, cy: c.y, w: r.w, h: r.h })
}

/** A placed mark. `page` is the 0-based page index in the source PDF. */
export type Placement<T = object> = { id: string; page: number; rect: MarkRect } & T
