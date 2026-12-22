import { useEffect, useState } from 'react'

/** Bytes of a font bundled with the app; null while loading (also after `url` changes). */
export function useFont(url: string) {
  const [loaded, setLoaded] = useState<{ url: string; font: Uint8Array | 'error' } | null>(null)
  useEffect(() => {
    let live = true
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
      .then((b) => live && setLoaded({ url, font: new Uint8Array(b) }))
      .catch(() => live && setLoaded({ url, font: 'error' }))
    return () => {
      live = false
    }
  }, [url])
  return loaded?.url === url ? loaded.font : null
}
