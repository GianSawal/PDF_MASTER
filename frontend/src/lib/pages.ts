export type Rotation = 0 | 90 | 180 | 270

/** One page in a working document. `rotation` is added on top of the page's own /Rotate. */
export type PageRef = { id: string; sourceId: string; index: number; rotation: Rotation }

export const newId = () => crypto.randomUUID()

export const pagesOf = (sourceId: string, count: number): PageRef[] =>
  Array.from({ length: count }, (_, index) => ({ id: newId(), sourceId, index, rotation: 0 }))

export const normalizeRotation = (deg: number) => ((((deg % 360) + 360) % 360) as Rotation)

export const rotatePages = (pages: PageRef[], ids: Set<string>, delta: 90 | -90): PageRef[] =>
  pages.map((p) => (ids.has(p.id) ? { ...p, rotation: normalizeRotation(p.rotation + delta) } : p))

export const removePages = (pages: PageRef[], ids: Set<string>): PageRef[] => pages.filter((p) => !ids.has(p.id))

/** Each copy is inserted right after its original and gets its own ID. */
export const duplicatePages = (pages: PageRef[], ids: Set<string>): PageRef[] =>
  pages.flatMap((p) => (ids.has(p.id) ? [p, { ...p, id: newId() }] : [p]))

export function movePage<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items
  const next = items.slice()
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Moves every selected page one step earlier (-1) or later (+1), keeping their relative order. */
export function moveSelected(pages: PageRef[], ids: Set<string>, dir: -1 | 1): PageRef[] {
  const next = pages.slice()
  const order = dir < 0 ? next.map((_, i) => i) : next.map((_, i) => next.length - 1 - i)
  for (const i of order) {
    const j = i + dir
    if (j < 0 || j >= next.length || !ids.has(next[i].id) || ids.has(next[j].id)) continue
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next.every((p, i) => p === pages[i]) ? pages : next
}
