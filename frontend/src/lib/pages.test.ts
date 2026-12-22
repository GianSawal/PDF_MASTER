import { expect, test } from 'vitest'
import { commit, historyOf, redo, undo } from './history'
import { duplicatePages, movePage, moveSelected, normalizeRotation, pagesOf, removePages, rotatePages } from './pages'

test('pagesOf gives unique stable IDs', () => {
  const pages = pagesOf('a', 3)
  expect(pages.map((p) => p.index)).toEqual([0, 1, 2])
  expect(new Set(pages.map((p) => p.id)).size).toBe(3)
})

test('rotation wraps in 90-degree steps both ways', () => {
  expect(normalizeRotation(-90)).toBe(270)
  expect(normalizeRotation(450)).toBe(90)
  const [p] = pagesOf('a', 1)
  const ids = new Set([p.id])
  expect(rotatePages(rotatePages([p], ids, -90), ids, -90)[0].rotation).toBe(180)
})

test('duplicates get their own ID and rotate/delete independently', () => {
  const pages = pagesOf('a', 2)
  const dup = duplicatePages(pages, new Set([pages[0].id]))
  expect(dup.map((p) => p.index)).toEqual([0, 0, 1])
  expect(dup[1].id).not.toBe(dup[0].id)
  const rotated = rotatePages(dup, new Set([dup[1].id]), 90)
  expect(rotated.map((p) => p.rotation)).toEqual([0, 90, 0])
  expect(removePages(rotated, new Set([dup[0].id])).map((p) => p.id)).toEqual([dup[1].id, dup[2].id])
})

test('movePage reorders and ignores out-of-range moves', () => {
  expect(movePage([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4])
  expect(movePage([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3])
  const same = [1, 2]
  expect(movePage(same, 0, 5)).toBe(same)
})

test('undo/redo walks history; a new change clears redo', () => {
  let h = historyOf(1)
  h = commit(h, 2)
  h = commit(h, 3)
  h = undo(h)
  expect(h.present).toBe(2)
  h = redo(h)
  expect(h.present).toBe(3)
  h = undo(undo(h))
  expect(h.present).toBe(1)
  expect(undo(h)).toBe(h)
  h = commit(h, 9)
  expect(h.future).toEqual([])
  expect(redo(h)).toBe(h)
  expect(commit(h, 9)).toBe(h) // no-op change isn't recorded
})

test('moveSelected shifts a block one step and stops at the edges', () => {
  const pages = pagesOf('a', 5)
  const ids = (...i: number[]) => new Set(i.map((n) => pages[n].id))
  const order = (ps: typeof pages) => ps.map((p) => p.index)
  expect(order(moveSelected(pages, ids(2), -1))).toEqual([0, 2, 1, 3, 4])
  expect(order(moveSelected(pages, ids(1, 3), 1))).toEqual([0, 2, 1, 4, 3])
  expect(order(moveSelected(pages, ids(0, 1, 3), -1))).toEqual([0, 1, 3, 2, 4])
  expect(moveSelected(pages, ids(0), -1)).toBe(pages)
  expect(moveSelected(pages, ids(3, 4), 1)).toBe(pages)
})
