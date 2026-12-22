import { useCallback, useEffect, useRef, useState } from 'react'
import { movePage } from './pages'
import { loadPdf, PdfLoadError, type LoadErrorCode, type PdfSource } from './loadPdf'

export type SourceEntry =
  | { key: string; file: File; status: 'loading' }
  | { key: string; file: File; status: 'ready'; source: PdfSource }
  | { key: string; file: File; status: 'error'; error: string; code: LoadErrorCode | 'unknown' }

/** Loads PDFs and tracks each file's state. Entry order is the display order, independent of load timing. */
export function useSources() {
  const [entries, setEntries] = useState<SourceEntry[]>([])
  const live = useRef(new Map<string, PdfSource | null>()) // key → loaded source (null while loading)

  const load = useCallback((key: string, file: File) => {
    live.current.set(key, null)
    loadPdf(file).then(
      (source) => {
        if (!live.current.has(key)) return void source.pdf.loadingTask.destroy() // removed while loading
        live.current.set(key, source)
        setEntries((es) => es.map((e) => (e.key === key ? { key, file, status: 'ready', source } : e)))
      },
      (err: unknown) => {
        if (!live.current.has(key)) return
        const known = err instanceof PdfLoadError
        const entry: SourceEntry = {
          key,
          file,
          status: 'error',
          error: known ? err.message : 'Something went wrong while opening this file. Try again.',
          code: known ? err.code : 'unknown',
        }
        setEntries((es) => es.map((e) => (e.key === key ? entry : e)))
      },
    )
  }, [])

  const add = useCallback(
    (files: File[]) => {
      const added = files.map((file) => ({ key: crypto.randomUUID(), file, status: 'loading' as const }))
      setEntries((es) => [...es, ...added])
      added.forEach((e) => load(e.key, e.file))
    },
    [load],
  )

  const retry = useCallback(
    (key: string) => {
      setEntries((es) => es.map((e) => (e.key === key ? { key, file: e.file, status: 'loading' } : e)))
      const entry = entries.find((e) => e.key === key)
      if (entry) load(key, entry.file)
    },
    [entries, load],
  )

  const remove = useCallback((key: string) => {
    live.current.get(key)?.pdf.loadingTask.destroy()
    live.current.delete(key)
    setEntries((es) => es.filter((e) => e.key !== key))
  }, [])

  const move = useCallback((from: number, to: number) => setEntries((es) => movePage(es, from, to)), [])

  // Release pdf.js documents when the tool closes. In development, StrictMode unmounts and remounts
  // immediately; releasing then would drop a file added in that instant, so wait and check we stayed unmounted.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const map = live.current
    return () => {
      mounted.current = false
      setTimeout(() => {
        if (mounted.current) return
        map.forEach((s) => s?.pdf.loadingTask.destroy())
        map.clear()
      })
    }
  }, [])

  return { entries, add, retry, remove, move }
}
