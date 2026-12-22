/** Jobs run by the local service (backend/). The only code in the app that sends a file anywhere. */
const API = '/api/v1/'

export type ServiceInfo = { kinds: string[]; max_file_bytes: number; retention_hours: number; /** A worker is running. */ worker: boolean }
type Job = { id: string; state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'; message: string; input_size: number; output_size: number | null }

const STOPPED = 'The local service stopped answering. Check that it is still running, then try again.'
const NO_WORKER = 'Compressing isn’t ready on this computer. MySQL may not be running. Try again in a moment.'

/** Null when the service isn't running. */
export async function serviceInfo(): Promise<ServiceInfo | null> {
  try {
    const r = await fetch(`${API}info/`)
    const info = r.ok ? await r.json() : null // without the service, this may be the app's own page: not JSON
    return Array.isArray(info?.kinds) ? info : null
  } catch {
    return null
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(API + path, init).catch(() => null)
  if (r?.ok) return r
  const body = await r?.json().catch(() => null)
  throw new Error(body?.error?.message ?? STOPPED)
}

/** XMLHttpRequest, because fetch can't report upload progress. */
function upload(kind: string, file: File, signal: AbortSignal, progress: (share: number) => void): Promise<Job> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const form = new FormData()
    form.append('kind', kind)
    form.append('file', file)
    xhr.open('POST', `${API}jobs/`)
    xhr.setRequestHeader('Idempotency-Key', crypto.randomUUID())
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total)
    xhr.onload = () => (xhr.status < 300 && xhr.response?.id ? resolve(xhr.response) : reject(new Error(xhr.response?.error?.message ?? STOPPED)))
    xhr.onerror = () => reject(new Error(STOPPED))
    xhr.onabort = () => reject(new Error('Cancelled'))
    signal.addEventListener('abort', () => xhr.abort())
    xhr.send(form)
  })
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sends the file, waits, and fetches the result. The service's copies are deleted as soon as the result
 * is here, or when cancelled or failed; if even that fails, they expire after `retention_hours`.
 */
export async function runJob(kind: string, file: File, signal: AbortSignal, progress: (text: string) => void): Promise<{ data: Blob; before: number; after: number; message: string }> {
  signal.throwIfAborted()
  progress('Copying to the local service…')
  const { id } = await upload(kind, file, signal, (share) => progress(share < 1 ? `Copying to the local service… ${Math.floor(share * 100)}%` : 'Checking the file…'))
  const remove = () => void fetch(`${API}jobs/${id}/`, { method: 'DELETE', keepalive: true }).catch(() => {})
  // Cancelling, or closing the page, also stops the work on the service.
  signal.addEventListener('abort', remove)
  window.addEventListener('pagehide', remove)
  try {
    const started = Date.now()
    for (;;) {
      signal.throwIfAborted()
      const job: Job = await (await request(`jobs/${id}/`, { signal })).json()
      if (job.state === 'succeeded') {
        progress('Getting the result…')
        const data = await (await request(`jobs/${id}/download/`, { signal })).blob()
        return { data, before: job.input_size, after: data.size, message: job.message }
      }
      if (job.state !== 'queued' && job.state !== 'running') throw new Error(job.message || 'The job was stopped. Try again.')
      if (job.state === 'queued' && Date.now() - started > 5000 && !(await serviceInfo())?.worker) throw new Error(NO_WORKER)
      const seconds = Math.floor((Date.now() - started) / 1000)
      progress(job.state === 'queued' ? 'Waiting for its turn…' : `Compressing…${seconds >= 3 ? ` ${seconds} s` : ''}`)
      await wait(500)
    }
  } finally {
    signal.removeEventListener('abort', remove)
    window.removeEventListener('pagehide', remove)
    remove()
  }
}
