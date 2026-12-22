// Development-only page (/__dev/placement) for testing the shared placement editor and mark export
// before the signature and stamp tools exist. Not routed in production builds.
import interBoldUrl from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?url'
import { useEffect, useState, type ReactNode } from 'react'
import { MarkArtView } from '../components/MarkArtView'
import { PlacementEditor } from '../components/PlacementEditor'
import { SingleFileGate } from '../components/SingleFileGate'
import { download } from '../lib/download'
import type { PdfSource } from '../lib/loadPdf'
import { addMarks, type MarkArt } from '../lib/marks'
import { usePlacements } from '../lib/placements'

export default function DevPlacement() {
  return <SingleFileGate>{(source, change) => <Harness source={source} change={change} />}</SingleFileGate>
}

/** 120 × 40 red PNG with a blue top-left quarter, so orientation shows in the exported page. */
async function testPng() {
  const c = document.createElement('canvas')
  ;[c.width, c.height] = [120, 40]
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ff0000'
  ctx.fillRect(0, 0, 120, 40)
  ctx.fillStyle = '#0000ff'
  ctx.fillRect(0, 0, 60, 20)
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

function Harness({ source, change }: { source: PdfSource; change: ReactNode }) {
  const api = usePlacements<{ label: string; art: MarkArt }>()
  const [armed, setArmed] = useState(true)
  const [kind, setKind] = useState<'text' | 'image'>('text')
  const [assets, setAssets] = useState<{ font: Uint8Array; png: Uint8Array }>()
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([fetch(interBoldUrl).then((r) => r.arrayBuffer()), testPng()]).then(([font, png]) => setAssets({ font: new Uint8Array(font), png }))
  }, [])

  const label = `B${api.marks.length + 1}`
  const art: MarkArt | null = !assets ? null : kind === 'image' ? { kind: 'image', bytes: assets.png } : { kind: 'text', font: assets.font, lines: [label, 'Peña'], color: [0.8, 0, 0] }
  const round = (n: number) => Math.round(n * 10) / 10

  async function exportPdf() {
    setError('')
    try {
      download(await addMarks(source.bytes, api.marks), 'dev_marked.pdf')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <PlacementEditor
      source={source}
      api={api}
      template={armed && art ? { w: 120, h: 40, data: { label, art } } : null}
      renderMark={(m) => (
        <div className="h-full w-full outline-1 outline-red-600/40">
          <MarkArtView art={m.art} w={m.rect.w} h={m.rect.h} />
        </div>
      )}
      describeMark={(m) => `Box ${m.label}`}
      options={
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={armed} onChange={(e) => setArmed(e.target.checked)} />
            Place boxes on click
          </label>
          <label className="flex items-center gap-2">
            Content
            <select value={kind} onChange={(e) => setKind(e.target.value as 'text' | 'image')} className="rounded border border-slate-300 px-1">
              <option value="text">Text</option>
              <option value="image">Image</option>
            </select>
          </label>
          <button type="button" onClick={exportPdf} disabled={!api.marks.length} className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50">
            Export marked PDF
          </button>
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </div>
      }
      footer={
        <pre data-testid="marks-json" tabIndex={0} className="overflow-auto rounded bg-slate-50 p-2 text-xs">
          {JSON.stringify(api.marks.map((m) => ({ label: m.label, page: m.page, cx: round(m.rect.cx), cy: round(m.rect.cy), w: round(m.rect.w), h: round(m.rect.h) })))}
        </pre>
      }
      change={change}
    />
  )
}
