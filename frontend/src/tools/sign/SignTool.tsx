import caveatUrl from '@expo-google-fonts/caveat/600SemiBold/Caveat_600SemiBold.ttf?url'
import dancingUrl from '@expo-google-fonts/dancing-script/600SemiBold/DancingScript_600SemiBold.ttf?url'
import greatVibesUrl from '@expo-google-fonts/great-vibes/400Regular/GreatVibes_400Regular.ttf?url'
import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { MarkArtView } from '../../components/MarkArtView'
import { PlacementEditor } from '../../components/PlacementEditor'
import { SingleFileGate } from '../../components/SingleFileGate'
import { download } from '../../lib/download'
import type { PdfSource } from '../../lib/loadPdf'
import { addMarks, missingChars, type MarkArt } from '../../lib/marks'
import { outputName } from '../../lib/names'
import { usePlacements } from '../../lib/placements'
import { imageBox, INKS, MAX_NAME_LENGTH, textBox, type Stroke } from '../../lib/signature'
import { readUpload, renderDrawing, type SignatureImage } from '../../lib/signatureImage'
import { DrawPad } from './DrawPad'

/** Script fonts for typed signatures, bundled with the app (SIL Open Font License 1.1). */
const FONTS = [
  { id: 'dancing', name: 'Dancing Script', url: dancingUrl },
  { id: 'vibes', name: 'Great Vibes', url: greatVibesUrl },
  { id: 'caveat', name: 'Caveat', url: caveatUrl },
]

type Method = 'draw' | 'type' | 'upload'
const METHODS: { id: Method; name: string }[] = [
  { id: 'draw', name: 'Draw' },
  { id: 'type', name: 'Type' },
  { id: 'upload', name: 'Upload' },
]
const NOUN: Record<Method, string> = { draw: 'Drawn signature', type: 'Typed signature', upload: 'Uploaded signature' }

type MarkData = { art: MarkArt; method: Method }
/** The signature ready to place: its content, default size, and a name for lists and screen readers. */
type Ready = { art: MarkArt; w: number; h: number; method: Method }

/**
 * Signature state lives here, above the file gate, so it survives choosing a different PDF.
 * It is only ever held in memory: leaving the tool unmounts it and drops the images.
 */
export default function SignTool() {
  const [method, setMethod] = useState<Method>('draw')
  const [ink, setInk] = useState(INKS[0].id)
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [drawn, setDrawn] = useState<{ from: Stroke[]; image: SignatureImage } | null>(null)
  const [name, setName] = useState('')
  const [fontId, setFontId] = useState(FONTS[0].id)
  const [fonts, setFonts] = useState<Map<string, Uint8Array> | 'error' | null>(null)
  const [upload, setUpload] = useState<{ image: SignatureImage; fileName: string } | null>(null)
  const [uploadError, setUploadError] = useState('')
  const inkColor = INKS.find((i) => i.id === ink)!

  // The drawing as a cropped PNG, re-rendered whenever the strokes or ink change.
  useEffect(() => {
    let live = true
    if (strokes.length) renderDrawing(strokes, inkColor.css).then((image) => live && setDrawn({ from: strokes, image }))
    return () => {
      live = false
    }
  }, [strokes, inkColor.css])

  // Fonts load the first time Type is chosen (from this app, not a font service).
  useEffect(() => {
    if (method !== 'type' || fonts) return
    Promise.all(FONTS.map((f) => fetch(f.url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))))
      .then((list) => setFonts(new Map(FONTS.map((f, i) => [f.id, new Uint8Array(list[i])]))))
      .catch(() => setFonts('error'))
  }, [method, fonts])

  const font = fonts instanceof Map ? fonts.get(fontId)! : null
  const trimmed = name.trim()
  const missing = useMemo(() => (font && trimmed ? missingChars(font, trimmed) : []), [font, trimmed])

  const ready: Ready | null = useMemo(() => {
    // Only the image made from the current strokes (rendering is async).
    if (method === 'draw' && drawn && drawn.from === strokes && strokes.length)
      return { art: { kind: 'image', bytes: drawn.image.bytes }, ...imageBox(drawn.image.width, drawn.image.height), method }
    if (method === 'upload' && upload) return { art: { kind: 'image', bytes: upload.image.bytes }, ...imageBox(upload.image.width, upload.image.height), method }
    if (method === 'type' && font && trimmed && !missing.length) {
      const art: MarkArt = { kind: 'text', font, lines: [trimmed], color: inkColor.rgb }
      return { art, ...textBox(art), method }
    }
    return null
  }, [method, drawn, strokes, upload, font, trimmed, missing.length, inkColor.rgb])

  async function onUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // the same file can be chosen again
    if (!file) return
    setUploadError('')
    try {
      setUpload({ image: await readUpload(file), fileName: file.name })
    } catch (err) {
      setUpload(null)
      setUploadError(err instanceof Error ? err.message : String(err))
    }
  }

  const choice = (checked: boolean) =>
    `relative flex cursor-pointer items-center justify-center rounded-md px-3 py-1.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-accent ${checked ? 'bg-white font-medium text-slate-900 shadow-sm' : 'text-slate-700 hover:text-slate-900'}`

  const settings = (
    <div className="flex flex-col gap-4 text-sm">
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-700">
        This places a picture of your signature on the page. It is a <strong className="font-semibold">visual mark</strong>, not a certificate-based digital
        signature.
      </p>

      <fieldset>
        <legend className="mb-1.5 font-semibold text-slate-900">Signature</legend>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
          {METHODS.map((m) => (
            <label key={m.id} className={choice(method === m.id)}>
              <input type="radio" name="sig-method" value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} className="sr-only" />
              {m.name}
            </label>
          ))}
        </div>
      </fieldset>

      {method === 'draw' && (
        <div className="flex flex-col gap-2">
          <DrawPad strokes={strokes} onChange={setStrokes} color={inkColor.css} />
          <p className="text-xs text-slate-600">Sign with a mouse, finger or pen. To sign with the keyboard, use Type or Upload.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length} className="rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40">
              Undo stroke
            </button>
            <button type="button" onClick={() => setStrokes([])} disabled={!strokes.length} className="rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40">
              Clear
            </button>
          </div>
        </div>
      )}

      {method === 'type' && (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-slate-900">Your name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_NAME_LENGTH}
              autoComplete="name"
              aria-invalid={missing.length > 0}
              aria-describedby={missing.length ? 'sig-missing' : undefined}
              className="rounded-md border border-slate-300 px-2.5 py-1.5"
            />
          </label>
          {missing.length > 0 && (
            <p id="sig-missing" role="alert" className="text-red-700">
              {FONTS.find((f) => f.id === fontId)!.name} can't show: {missing.join(' ')}. Remove {missing.length === 1 ? 'it' : 'them'} or pick another font.
            </p>
          )}
          {fonts === 'error' ? (
            <p role="alert" className="text-red-700">
              The signature fonts couldn't be loaded. Reload the page and try again.
            </p>
          ) : !fonts ? (
            <p role="status" className="text-slate-600">
              Loading fonts…
            </p>
          ) : (
            <fieldset>
              <legend className="mb-1.5 font-medium text-slate-900">Font</legend>
              <div className="flex flex-col gap-1.5">
                {FONTS.map((f) => (
                  <label key={f.id} className={`relative flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1 has-focus-visible:outline-2 has-focus-visible:outline-accent ${fontId === f.id ? 'border-accent bg-accent-soft/30' : 'border-slate-200 hover:border-slate-300'}`}>
                    <input type="radio" name="sig-font" value={f.id} checked={fontId === f.id} onChange={() => setFontId(f.id)} className="sr-only" />
                    <span className="sr-only">{f.name}</span>
                    <span className="h-10 w-60" aria-hidden="true">
                      <MarkArtView art={{ kind: 'text', font: fonts.get(f.id)!, lines: [trimmed && !missingChars(fonts.get(f.id)!, trimmed).length ? trimmed : f.name], color: inkColor.rgb }} w={240} h={40} />
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      )}

      {method === 'upload' && (
        <div className="flex flex-col gap-2">
          <label className="relative inline-flex w-fit cursor-pointer items-center rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50 has-focus-visible:outline-2 has-focus-visible:outline-accent">
            <input type="file" accept="image/png,image/jpeg" onChange={onUpload} className="sr-only" data-testid="signature-upload" />
            {upload ? 'Choose a different image' : 'Choose a PNG or JPG'}
          </label>
          {upload && <p className="truncate text-slate-700">{upload.fileName}</p>}
          {uploadError && (
            <p role="alert" className="text-red-700">
              {uploadError}
            </p>
          )}
          <p className="text-xs text-slate-600">
            PNG or JPG, up to 10 MB. A PNG with a transparent background looks best. JPG has no transparent background, so the paper around your signature
            shows as a white box.
          </p>
        </div>
      )}

      {method !== 'upload' && (
        <fieldset>
          <legend className="mb-1.5 font-medium text-slate-900">Ink</legend>
          <div className="flex gap-2">
            {INKS.map((i) => (
              <label key={i.id} className={`relative flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 has-focus-visible:outline-2 has-focus-visible:outline-accent ${ink === i.id ? 'border-accent' : 'border-slate-300'}`}>
                <input type="radio" name="sig-ink" value={i.id} checked={ink === i.id} onChange={() => setInk(i.id)} className="sr-only" />
                <span aria-hidden="true" className="size-3.5 rounded-full" style={{ background: i.css }} />
                {i.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  )

  return <SingleFileGate>{(source, change) => <Workspace source={source} change={change} ready={ready} settings={settings} />}</SingleFileGate>
}

function Workspace({ source, change, ready, settings }: { source: PdfSource; change: ReactNode; ready: Ready | null; settings: ReactNode }) {
  const api = usePlacements<MarkData>()
  const [placing, setPlacing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileName = outputName(source.name, 'signature-added')

  // One click places one signature; "Place signature" arms the next.
  const placingApi = useMemo(
    () => ({
      ...api,
      add: (...args: Parameters<typeof api.add>) => {
        setPlacing(false)
        return api.add(...args)
      },
    }),
    [api],
  )

  async function save() {
    setError('')
    setBusy(true)
    try {
      download(await addMarks(source.bytes, api.marks), fileName)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PlacementEditor
      source={source}
      api={placingApi}
      template={placing && ready ? { w: ready.w, h: ready.h, data: { art: ready.art, method: ready.method } } : null}
      renderMark={(m) => <MarkArtView art={m.art} w={m.rect.w} h={m.rect.h} />}
      describeMark={(m) => NOUN[m.method]}
      options={
        <>
          {settings}
          <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 text-sm">
            {ready && (
              <div className="h-16 rounded-lg border border-dashed border-slate-300 bg-white p-1" aria-hidden="true">
                <div className="mx-auto h-full" style={{ aspectRatio: `${ready.w} / ${ready.h}`, maxWidth: '100%' }}>
                  <MarkArtView art={ready.art} w={ready.w} h={ready.h} />
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setPlacing((p) => !p)}
              disabled={!ready}
              aria-pressed={placing && !!ready}
              className="rounded-lg border border-accent px-3 py-1.5 font-medium text-accent hover:bg-accent-soft/40 disabled:border-slate-300 disabled:text-slate-500 disabled:hover:bg-transparent"
            >
              {placing && ready ? 'Cancel placing' : api.marks.length ? 'Place another' : 'Place signature'}
            </button>
            {!ready && <p className="text-slate-600">Draw, type or upload your signature first.</p>}
            {api.marks.length > 0 && <p className="text-xs text-slate-600">Changes to the signature apply to the ones you place next.</p>}
          </div>
        </>
      }
      footer={
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 text-sm">
          <p className="truncate text-slate-700">
            Saves as <span className="font-medium text-slate-900">{fileName}</span>
          </p>
          <button type="button" onClick={save} disabled={!api.marks.length || busy} className="rounded-lg bg-accent px-3 py-2 font-medium text-white disabled:opacity-50">
            {busy ? 'Adding signature…' : 'Download PDF'}
          </button>
          {!api.marks.length && <p className="text-slate-600">Place at least one signature to download.</p>}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
      }
      change={change}
    />
  )
}
