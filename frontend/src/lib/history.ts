import { useCallback, useState } from 'react'

/** `rev` changes on every commit, undo and redo, so views can key off it. */
export type History<T> = { past: T[]; present: T; future: T[]; rev: number }

const LIMIT = 100

export const historyOf = <T,>(present: T): History<T> => ({ past: [], present, future: [], rev: 0 })

export function commit<T>(h: History<T>, next: T): History<T> {
  if (Object.is(next, h.present)) return h
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], rev: h.rev + 1 }
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], rev: h.rev + 1 }
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), rev: h.rev + 1 }
}

export function useHistory<T>(initial: T) {
  const [h, setH] = useState(() => historyOf(initial))
  return {
    state: h.present,
    set: useCallback((fn: (prev: T) => T) => setH((cur) => commit(cur, fn(cur.present))), []),
    reset: useCallback((value: T) => setH(historyOf(value)), []),
    undo: useCallback(() => setH(undo), []),
    redo: useCallback(() => setH(redo), []),
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
    rev: h.rev,
  }
}
