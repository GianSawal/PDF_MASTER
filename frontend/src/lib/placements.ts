import { useCallback, useState } from 'react'
import { clampRect, rectFromView, rectToView, type MarkRect, type PageGeometry, type Placement } from './geometry'
import { useHistory } from './history'
import { newId } from './pages'

/** Smallest mark side, in PDF units (points). */
export const MIN_MARK = 8

/** Moves a mark by a distance in view space (what the user sees), whatever the page rotation. Result stays on the page. */
export function moveInView(g: PageGeometry, r: MarkRect, dx: number, dy: number, scale = 1): MarkRect {
  const v = rectToView(g, scale, r)
  return clampRect(g, rectFromView(g, scale, { ...v, left: v.left + dx, top: v.top + dy }))
}

/** Scales a mark about its centre, keeping its aspect ratio, at least MIN_MARK on the short side and on the page. */
export function resizeBy(g: PageGeometry, r: MarkRect, factor: number): MarkRect {
  const f = Math.max(factor, MIN_MARK / Math.min(r.w, r.h))
  return clampRect(g, { ...r, w: r.w * f, h: r.h * f })
}

/**
 * Resize by dragging a corner: the opposite corner stays put, aspect ratio is kept.
 * `corner` is the dragged corner's direction (-1 = left/top, 1 = right/bottom); `pointer` and the result are in view space.
 */
export function resizeFromCorner(
  start: { left: number; top: number; width: number; height: number },
  corner: { x: -1 | 1; y: -1 | 1 },
  pointer: { x: number; y: number },
  minSide: number,
) {
  const aspect = start.width / start.height
  const anchor = { x: corner.x > 0 ? start.left : start.left + start.width, y: corner.y > 0 ? start.top : start.top + start.height }
  const dx = Math.max(0, (pointer.x - anchor.x) * corner.x)
  const dy = Math.max(0, (pointer.y - anchor.y) * corner.y)
  let width = Math.max(dx, dy * aspect)
  width = Math.max(width, minSide * Math.max(1, aspect))
  const height = width / aspect
  return { left: corner.x > 0 ? anchor.x : anchor.x - width, top: corner.y > 0 ? anchor.y : anchor.y - height, width, height }
}

/** Placement list with undo/redo and selection. `T` is the tool's own mark data (image, text, colour…). */
export function usePlacements<T extends object>() {
  const history = useHistory<Placement<T>[]>([])
  const { set } = history
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const marks = history.state
  const selected = marks.find((m) => m.id === selectedId) ?? null

  const add = useCallback(
    (page: number, rect: MarkRect, data: T) => {
      const id = newId()
      set((ms) => [...ms, { ...data, id, page, rect } as Placement<T>])
      setSelectedId(id)
      return id
    },
    [set],
  )
  /** Several marks in one undo step (e.g. a stamp on every page). Selects the first. */
  const addMany = useCallback(
    (items: { page: number; rect: MarkRect; data: T }[]) => {
      const added = items.map((it) => ({ ...it.data, id: newId(), page: it.page, rect: it.rect }) as Placement<T>)
      if (!added.length) return []
      set((ms) => [...ms, ...added])
      setSelectedId(added[0].id)
      return added.map((m) => m.id)
    },
    [set],
  )
  const update = useCallback(
    (id: string, change: Partial<Placement<T>>) => set((ms) => ms.map((m) => (m.id === id ? { ...m, ...change } : m))),
    [set],
  )
  const remove = useCallback(
    (id: string) => {
      set((ms) => ms.filter((m) => m.id !== id))
      setSelectedId((cur) => (cur === id ? null : cur))
    },
    [set],
  )

  return {
    marks,
    selected,
    select: setSelectedId,
    add,
    addMany,
    update,
    remove,
    undo: history.undo,
    redo: history.redo,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  }
}

export type PlacementsApi<T extends object> = ReturnType<typeof usePlacements<T>>
