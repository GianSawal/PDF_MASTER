/** Jobs run by the local service (backend/). The only code in the app that sends a file anywhere. */
const API = '/api/v1/'

export type ServiceInfo = { kinds: string[]; max_file_bytes: number; retention_hours: number; /** A worker is running. */ worker: boolean }
export type JobRequest = { kind: string; /** Like 1-3,5; all pages when missing. */ pages?: string; /** What the person sees while it runs. */ doing: string }
type Job = { id: string; state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'; message: string; /** Percent, when known. */ progress?: number | null; input_size: number; output_size: number | null }

const STOPPED = 'The local service stopped answering. Check that it is still running, then try again.'
const NO_WORKER = 'The local service isn’t ready. MySQL may not be running. Try again in a moment.'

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
function upload({ kind, pages }: JobRequest, file: File, signal: AbortSignal, progress: (share: number) => void): Promise<Job> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const form = new FormData()
    form.append('kind', kind)
    if (pages) form.append('pages', pages)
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

/** Work done while waiting, with no job on the service: the file, and the password or words sent with it, are kept nowhere. */
function atOnce(path: string, fields: Record<string, string>, file: File, doing: string, signal: AbortSignal, progress: (text: string) => void): Promise<{ data: Blob; notes: string | null }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const xhr = new XMLHttpRequest()
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.append(name, value)
    form.append('file', file)
    xhr.open('POST', API + path)
    xhr.setRequestHeader('X-Toolkit', '1')
    xhr.responseType = 'blob'
    progress(doing)
    xhr.upload.onprogress = (e) => progress(e.lengthComputable && e.loaded < e.total ? `Copying to the local service… ${Math.floor((e.loaded / e.total) * 100)}%` : doing)
    xhr.onload = async () => {
      if (xhr.status === 200) return resolve({ data: xhr.response, notes: xhr.getResponseHeader('X-Notes') })
      const body = await (xhr.response as Blob).text().then(JSON.parse).catch(() => null)
      reject(new Error(body?.error?.message ?? STOPPED))
    }
    xhr.onerror = () => reject(new Error(STOPPED))
    xhr.onabort = () => reject(new Error('Cancelled'))
    signal.addEventListener('abort', () => xhr.abort())
    xhr.send(form)
  })
}

export const changePassword = async (kind: 'protect' | 'unlock', file: File, password: string, signal: AbortSignal, progress: (text: string) => void) =>
  (await atOnce('passwords/', { kind, password }, file, kind === 'protect' ? 'Adding the password…' : 'Removing the password…', signal, progress)).data

export type Align = 'left' | 'centre' | 'right'
export type TextStyle = { size: number; family: 'arial' | 'times' | 'calibri' | 'courier'; bold: boolean; /** Like #1f2937 */ color: string }
/** `box`: x0, y0, x1, y1 in PDF units. `align`: the service's guess. `style`: for new text near it. */
export type TextLine = { id: number; text: string; box: [number, number, number, number]; align: Align; style: TextStyle }
/** `left_out`: the page has text that can't be changed. */
export type TextPage = { lines: TextLine[]; left_out: boolean }
export type TextChange = { page: number; line: number; was: string; text: string; align: Align; /** Smaller letters if it is too long. */ fit: boolean }
/** `x`, `y`: where the text starts, on its baseline, in PDF units. */
export type NewText = TextStyle & { id: string; page: number; x: number; y: number; text: string }
export type TextWork = { changes: TextChange[]; added: NewText[] }
/** For a change (`page`, `line`) or new text (`id`). `width`: of new text, in PDF units. `font`: a similar font was used. `over`: this many times longer than its space. `size`: percent, when made smaller. */
export type TextNote = { page?: number; line?: number; id?: string; width?: number; font: string | null; over?: number | null; size?: number }

export async function readText(file: File, signal: AbortSignal): Promise<TextPage[]> {
  const { data } = await atOnce('text/', {}, file, '', signal, () => {})
  return JSON.parse(await data.text()).pages
}

export async function changeText(file: File, work: TextWork, signal: AbortSignal): Promise<{ data: Blob; notes: TextNote[] }> {
  const { data, notes } = await atOnce('text/', Object.fromEntries(Object.entries(work).filter(([, list]) => list.length).map(([name, list]) => [name, JSON.stringify(list)])), file, '', signal, () => {})
  return { data, notes: JSON.parse(notes ?? '[]') }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sends the file, waits, and fetches the result. The service's copies are deleted as soon as the result
 * is here, or when cancelled or failed; if even that fails, they expire after `retention_hours`.
 */
export async function runJob(job: JobRequest, file: File, signal: AbortSignal, progress: (text: string) => void): Promise<{ data: Blob; before: number; after: number; message: string }> {
  signal.throwIfAborted()
  progress('Copying to the local service…')
  const { id } = await upload(job, file, signal, (share) => progress(share < 1 ? `Copying to the local service… ${Math.floor(share * 100)}%` : 'Checking the file…'))
  const remove = () => void fetch(`${API}jobs/${id}/`, { method: 'DELETE', keepalive: true }).catch(() => {})
  // Cancelling, or closing the page, also stops the work on the service.
  signal.addEventListener('abort', remove)
  window.addEventListener('pagehide', remove)
  try {
    const started = Date.now()
    for (;;) {
      signal.throwIfAborted()
      const now: Job = await (await request(`jobs/${id}/`, { signal })).json()
      if (now.state === 'succeeded') {
        progress('Getting the result…')
        const data = await (await request(`jobs/${id}/download/`, { signal })).blob()
        return { data, before: now.input_size, after: data.size, message: now.message }
      }
      if (now.state !== 'queued' && now.state !== 'running') throw new Error(now.message || 'The job was stopped. Try again.')
      if (now.state === 'queued' && Date.now() - started > 5000 && !(await serviceInfo())?.worker) throw new Error(NO_WORKER)
      const seconds = Math.floor((Date.now() - started) / 1000)
      progress(now.state === 'queued' ? 'Waiting for its turn…' : `${job.doing}…${now.progress ? ` ${now.progress}%` : seconds >= 3 ? ` ${seconds} s` : ''}`)
      await wait(500)
    }
  } finally {
    signal.removeEventListener('abort', remove)
    window.removeEventListener('pagehide', remove)
    remove()
  }
}
