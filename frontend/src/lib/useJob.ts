import { useEffect, useRef, useState } from 'react'
import { runJob, type JobRequest } from './jobs'

/** Runs one job at a time on the local service. Leaving the page that uses this stops it, and deletes the service's copy. */
export function useJob() {
  const [running, setRunning] = useState(false)
  const left = useRef(new AbortController())
  useEffect(() => {
    const ac = (left.current = new AbortController())
    return () => ac.abort()
  }, [])

  async function run(request: JobRequest, file: { name: string; bytes: Uint8Array } | File, signal: AbortSignal, progress: (text: string) => void) {
    setRunning(true)
    try {
      const upload = file instanceof File ? file : new File([file.bytes as BlobPart], file.name, { type: 'application/pdf' })
      return await runJob(request, upload, AbortSignal.any([signal, left.current.signal]), progress)
    } finally {
      setRunning(false)
    }
  }
  return { running, run }
}

/** Shown before anything is sent. */
export const copyNote = (hours: number) =>
  `Your file is copied to the service on this computer, not to the internet. The copy is deleted when the result is ready, or after ${hours} hours if something interrupts it.`
