import interBoldUrl from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?url'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MarkArtView } from '../../components/MarkArtView'
import { PlacementEditor } from '../../components/PlacementEditor'
import { SingleFileGate } from '../../components/SingleFileGate'
import { download } from '../../lib/download'
import { samePlaceOn, type MarkRect, type PageGeometry } from '../../lib/geometry'
import type { PdfSource } from '../../lib/loadPdf'
import { addMarks, missingChars, textWidthFor, type TextArt } from '../../lib/marks'
import { outputName } from '../../lib/names'
import { usePlacements } from '../../lib/placements'
import { expand, formatRanges, parseRanges } from '../../lib/ranges'
import { cleanStampText, COLORS, dateByDefault, formatStampTime, MAX_STAMP_TEXT, PRESETS, SIZES, stampArt, TIME_ZONE, type Preset } from '../../lib/stamp'
import { useFont } from '../../lib/useFont'
import { useGeometries } from '../../lib/useGeometries'

type Kind = Preset | 'custom'
type Target = 'this' | 'all' | 'ranges'
type MarkData = { art: TextArt; label: string }

/** What a click places: the stamp's look, and whether it carries the time of placing. */
type Stamp = { label: string; withTime: boolean; color: (typeof COLORS)[number]; opacity: number; h: number }

/** Settings live above the file gate, so they survive choosing a different PDF. */
export default function StampTool() {
  const [kind, setKind] = useState<Kind>('RECEIVED')
  const [custom, setCustom] = useState('')
  const [withTime, setWithTime] = useState(dateByDefault('RECEIVED'))
  const [colorId, setColorId] = useState(COLORS[0].id)
  const [sizeId, setSizeId] = useState<string>('M')
  const [opacity, setOpacity] = useState(90)
  const font = useFont(interBoldUrl)
  const [now, setNow] = useState(() => new Date())

  // Keeps the preview's clock current. The time on a placed stamp is taken when it is placed.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(t)
  }, [])

  function choose(k: Kind) {
    setKind(k)
    setWithTime(dateByDefault(k))
  }

  const label = kind === 'custom' ? cleanStampText(custom) : kind
  const missing = useMemo(() => (font instanceof Uint8Array && label ? missingChars(font, label) : []), [font, label])
  const stamp: Stamp | null =
    font instanceof Uint8Array && label && !missing.length
      ? { label, withTime, color: COLORS.find((c) => c.id === colorId)!, opacity: opacity / 100, h: SIZES.find((s) => s.id === sizeId)!.h }
      : null

  const choice = (checked: boolean) =>
    `relative flex cursor-pointer items-center justify-center gap-2 rounded-md border px-2.5 py-1.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-accent ${checked ? 'border-accent bg-accent-soft/30 font-medium text-slate-900' : 'border-slate-300 text-slate-700 hover:border-slate-400'}`

  const settings = (
    <div className="flex flex-col gap-4 text-sm">
      <fieldset>
        <legend className="mb-1.5 font-semibold text-slate-900">Stamp</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {[...PRESETS, 'custom' as const].map((k) => (
            <label key={k} className={choice(kind === k)}>
              <input type="radio" name="stamp-kind" value={k} checked={kind === k} onChange={() => choose(k)} className="sr-only" />
              {k === 'custom' ? 'Custom text' : k}
            </label>
          ))}
        </div>
      </fieldset>

      {kind === 'custom' && (
        <label className="flex flex-col gap-1">
          <span className="font-medium text-slate-900">Stamp text</span>
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            maxLength={MAX_STAMP_TEXT}
            aria-invalid={missing.length > 0}
            aria-describedby={missing.length ? 'stamp-missing' : undefined}
            className="rounded-md border border-slate-300 px-2.5 py-1.5"
          />
        </label>
      )}
      {missing.length > 0 && (
        <p id="stamp-missing" role="alert" className="text-red-700">
          The stamp font can't show: {missing.join(' ')}. Remove {missing.length === 1 ? 'it' : 'them'} to place the stamp.
        </p>
      )}
      {font === 'error' && (
        <p role="alert" className="text-red-700">
          The stamp font couldn't be loaded. Reload the page and try again.
        </p>
      )}

      <div>
        <label className="flex items-center gap-2 font-medium text-slate-900">
          <input type="checkbox" checked={withTime} onChange={(e) => setWithTime(e.target.checked)} className="size-4 accent-accent" />
          Add date and time
        </label>
        <p className="mt-1 text-xs text-slate-600">
          Philippine time ({TIME_ZONE.id}, {TIME_ZONE.offset}). Each stamp shows the time you place it
          {withTime ? <>, for example {formatStampTime(now)}.</> : '.'}
        </p>
      </div>

      <fieldset>
        <legend className="mb-1.5 font-medium text-slate-900">Colour</legend>
        <div className="grid grid-cols-4 gap-1.5">
          {COLORS.map((c) => (
            <label key={c.id} className={choice(colorId === c.id)}>
              <input type="radio" name="stamp-color" value={c.id} checked={colorId === c.id} onChange={() => setColorId(c.id)} className="sr-only" />
              <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full" style={{ background: c.css }} />
              {c.name}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 font-medium text-slate-900">Size</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {SIZES.map((s) => (
            <label key={s.id} className={choice(sizeId === s.id)}>
              <input type="radio" name="stamp-size" value={s.id} checked={sizeId === s.id} onChange={() => setSizeId(s.id)} className="sr-only" />
              {s.name}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1">
        <span className="flex justify-between font-medium text-slate-900">
          Opacity <span className="font-normal text-slate-700">{opacity}%</span>
        </span>
        <input type="range" min={20} max={100} step={5} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="accent-accent" />
      </label>
    </div>
  )

  return <SingleFileGate>{(source, change) => <Workspace source={source} change={change} font={font instanceof Uint8Array ? font : null} stamp={stamp} now={now} settings={settings} />}</SingleFileGate>
}

function Workspace(props: { source: PdfSource; change: ReactNode; font: Uint8Array | null; stamp: Stamp | null; now: Date; settings: ReactNode }) {
  const { source, change, font, stamp, now, settings } = props
  const api = usePlacements<MarkData>()
  const [placing, setPlacing] = useState(false)
  const [target, setTarget] = useState<Target>('this')
  const [rangeText, setRangeText] = useState('')
  const geoms = useGeometries(source) // to put a stamp at the same spot on other pages
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileName = outputName(source.name, 'stamped')
  const n = source.pageCount

  const ranges = target === 'ranges' ? parseRanges(rangeText, n) : null
  const rangePages = ranges?.ok ? [...new Set(ranges.ranges.flatMap(expand))].sort((a, b) => a - b).map((p) => p - 1) : null
  const targetOk = target !== 'ranges' || !!rangePages

  const art = (time: Date | null) => stampArt(font!, { text: stamp!.label, time, color: stamp!.color.rgb, opacity: stamp!.opacity })
  const preview = stamp && font ? art(stamp.withTime ? now : null) : null
  const box = preview && stamp ? { w: textWidthFor(preview, stamp.h), h: stamp.h } : null

  /** One click: a stamp on each target page, at the same spot, all with the time of this click. */
  function onPlace(page: number, rect: MarkRect, data: MarkData, g: PageGeometry) {
    setPlacing(false)
    const pages = target === 'this' ? [page] : target === 'all' ? Array.from({ length: n }, (_, i) => i) : rangePages!
    const stamped = { ...data, art: art(stamp!.withTime ? new Date() : null) }
    // The shown page first, so its stamp is the one selected and focused.
    const ordered = [...pages].sort((a, b) => (a === page ? -1 : b === page ? 1 : a - b))
    api.addMany(ordered.map((p) => ({ page: p, rect: p === page ? rect : samePlaceOn(g, rect, geoms![p]), data: stamped })))
    const where = pages.length === 1 ? `page ${pages[0] + 1}` : `${pages.length} pages: ${formatRanges(pages.map((p) => p + 1))}`
    return `${data.label} stamp placed on ${where}.`
  }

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

  const canPlace = !!(stamp && box && geoms && targetOk)

  return (
    <PlacementEditor
      source={source}
      api={api}
      onPlace={onPlace}
      template={placing && canPlace ? { w: box!.w, h: box!.h, data: { art: preview!, label: stamp!.label } } : null}
      renderMark={(m) => <MarkArtView art={m.art} w={m.rect.w} h={m.rect.h} />}
      describeMark={(m) => `${m.label} stamp`}
      options={
        <>
          {settings}
          <fieldset className="text-sm">
            <legend className="mb-1.5 font-medium text-slate-900">Put it on</legend>
            <div className="flex flex-col gap-1">
              {(
                [
                  ['this', 'The page I click'],
                  ['all', `All pages (${n})`],
                  ['ranges', 'These pages:'],
                ] as const
              ).map(([id, text]) => (
                <label key={id} className="flex items-center gap-2">
                  <input type="radio" name="stamp-target" value={id} checked={target === id} onChange={() => setTarget(id)} className="accent-accent" />
                  {text}
                </label>
              ))}
              {target === 'ranges' && (
                <>
                  <input
                    value={rangeText}
                    onChange={(e) => setRangeText(e.target.value)}
                    placeholder="e.g. 1-3, 5"
                    aria-label="Pages to stamp"
                    aria-invalid={!!ranges && !ranges.ok}
                    aria-describedby="stamp-ranges-help"
                    className="ml-6 rounded-md border border-slate-300 px-2.5 py-1.5"
                  />
                  <p id="stamp-ranges-help" className={`ml-6 text-xs ${ranges && !ranges.ok && rangeText.trim() ? 'text-red-700' : 'text-slate-600'}`}>
                    {ranges && !ranges.ok ? (rangeText.trim() ? ranges.error : `Page numbers 1–${n}, like 1-3, 5.`) : `Stamps pages ${formatRanges(rangePages!.map((p) => p + 1))}.`}
                  </p>
                </>
              )}
              {target !== 'this' && <p className="text-xs text-slate-600">Click any page to set the position; each stamped page gets it at the same spot.</p>}
            </div>
          </fieldset>
          <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 text-sm">
            {preview && box && (
              <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-2" aria-hidden="true">
                <div className="h-full max-w-full" style={{ aspectRatio: `${box.w} / ${box.h}` }}>
                  <MarkArtView art={preview} w={box.w} h={box.h} />
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setPlacing((p) => !p)}
              disabled={!canPlace}
              aria-pressed={placing && canPlace}
              className="rounded-lg border border-accent px-3 py-1.5 font-medium text-accent hover:bg-accent-soft/40 disabled:border-slate-300 disabled:text-slate-500 disabled:hover:bg-transparent"
            >
              {placing && canPlace ? 'Cancel placing' : api.marks.length ? 'Place another' : 'Place stamp'}
            </button>
            {api.marks.length > 0 && <p className="text-xs text-slate-600">Changes to the settings apply to the stamps you place next.</p>}
          </div>
        </>
      }
      footer={
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 text-sm">
          <p className="truncate text-slate-700">
            Saves as <span className="font-medium text-slate-900">{fileName}</span>
          </p>
          <button type="button" onClick={save} disabled={!api.marks.length || busy} className="rounded-lg bg-accent px-3 py-2 font-medium text-white disabled:opacity-50">
            {busy ? 'Adding stamps…' : 'Download PDF'}
          </button>
          {!api.marks.length && <p className="text-slate-600">Place at least one stamp to download.</p>}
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
