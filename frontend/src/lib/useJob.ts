import { useEffect, useRef, useState } from 'react'
import { runJob, type JobRequest } from './jobs'
import type { PdfSource } from './loadPdf'

/** Runs one job at a time on the local service. Leaving the tool or changing the file stops it, and deletes the service's copy. */
export function useJob(source: PdfSource) {
  const [running, setRunning] = useState(false)
  const left = useRef(new AbortController())
  useEffect(() => {
    const ac = (left.current = new AbortController())
    return () => ac.abort()
  }, [])

  async function run(request: JobRequest, signal: AbortSignal, progress: (text: string) => void) {
    setRunning(true)
    try {
      const file = new File([source.bytes as BlobPart], source.name, { type: 'application/pdf' })
      return await runJob(request, file, AbortSignal.any([signal, left.current.signal]), progress)
    } finally {
      setRunning(false)
    }
  }
  return { running, run }
}

/** Shown before anything is sent. */
export const copyNote = (hours: number) =>
  `Your file is copied to the service on this computer, not to the internet. The copy is deleted when the result is ready, or after ${hours} hours if something interrupts it.`
