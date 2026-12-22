import { useEffect, useRef } from 'react'
import { rectToView, viewSize, type PageGeometry } from '../../lib/geometry'
import type { FieldProblem, FieldValue, FormField, FormWidget } from '../../lib/forms'

type Common = { field: FormField; value: FieldValue; onChange: (v: FieldValue) => void }

const chosen = (value: FieldValue) => (Array.isArray(value) ? value : value ? [value] : [])

/** Text and dropdown fields, on the page and in the list. */
function ValueInput({ field, value, onChange, ...rest }: Common & { id?: string; className: string; style?: React.CSSProperties; 'aria-label'?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) {
  const text = chosen(value)[0] ?? ''
  const required = field.required || undefined
  if (field.kind === 'text') {
    const props = { ...rest, value: text, 'aria-required': required, autoComplete: 'off', onChange: (e: { target: { value: string } }) => onChange(e.target.value) }
    return field.multiline ? <textarea rows={3} {...props} /> : <input {...props} />
  }
  const option = field.options.find((o) => o.value === text)
  if (field.editable) {
    // Shows and accepts labels; keeps the option's own value.
    const list = `${rest.id ?? `page-${field.name}`}-options`
    return (
      <>
        <input
          {...rest}
          list={list}
          value={option?.label ?? text}
          aria-required={required}
          autoComplete="off"
          onChange={(e) => onChange(field.options.find((o) => o.label === e.target.value)?.value ?? e.target.value)}
        />
        <datalist id={list}>
          {field.options.map((o, i) => (
            <option key={i} value={o.label} />
          ))}
        </datalist>
      </>
    )
  }
  return (
    <select {...rest} value={text} aria-required={required} onChange={(e) => onChange(e.target.value)}>
      <option value="">{field.options.some((o) => !o.value) ? '' : 'None chosen'}</option>
      {text && !option && <option value={text}>{text}</option>}
      {field.options.filter((o) => o.value).map((o, i) => (
        <option key={i} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** Tick boxes or radio buttons for the options of a list, radio group or checkbox group. */
function Options({ field, value, onChange, name, className }: Common & { name: string; className: string }) {
  const options = field.kind === 'list' ? field.options : [...new Set(field.widgets.map((w) => w.on))].map((on) => ({ value: on, label: on }))
  const now = chosen(value)
  const radio = field.kind === 'radio' || (field.kind === 'list' && !field.multiSelect)
  return options.map((o, i) => (
    <label key={i} className={className}>
      <input
        type={radio ? 'radio' : 'checkbox'}
        name={name}
        checked={now.includes(o.value)}
        onChange={(e) => {
          if (field.kind !== 'list') onChange(e.target.checked ? o.value : '')
          else if (radio) onChange([o.value])
          // In the form's own order, whatever order they are ticked in
          else onChange(options.map((x) => x.value).filter((v) => (v === o.value ? e.target.checked : now.includes(v))))
        }}
        className="shrink-0 accent-accent"
      />
      {o.label}
    </label>
  ))
}

/** One box of a field, over the page preview. Opaque: it hides the value already drawn in the file. */
export function PageField({ field, widget, g, value, onChange, active, invalid, onFocus }: Common & { widget: FormWidget; g: PageGeometry; active: boolean; invalid: boolean; onFocus: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  // When zoomed in, bring the field into view. Not scrollIntoView: it would also scroll the window, away from the list.
  useEffect(() => {
    const el = box.current
    const stage = el?.closest('.overflow-auto')
    if (!active || !el || !stage || el.contains(document.activeElement)) return
    const [a, b] = [el.getBoundingClientRect(), stage.getBoundingClientRect()]
    const by = (lo: number, hi: number, min: number, max: number) => (lo < min || hi > max ? (lo + hi - min - max) / 2 : 0)
    stage.scrollBy(by(a.left, a.right, b.left, b.right), by(a.top, a.bottom, b.top, b.bottom))
  }, [active])

  const page = viewSize(g, 1)
  const v = rectToView(g, 1, widget.rect)
  const pct = (a: number, of: number) => `${(a / of) * 100}%`
  const tall = field.multiline || field.kind === 'list'
  // ponytail: close to the saved size, but long text scrolls here while the saved copy shrinks it to fit
  const size = field.fontSize || (tall ? 12 : Math.min(v.height * 0.7, 24))
  const fontSize = `${(size / page.width) * 100}cqw`
  const fill = 'block size-full bg-accent-soft text-slate-900'

  return (
    <div
      ref={box}
      data-field={field.name}
      onFocus={onFocus}
      className={`pointer-events-auto absolute bg-accent-soft ${invalid ? 'ring-2 ring-red-600' : active ? 'ring-2 ring-accent' : 'ring-1 ring-accent/50'}`}
      style={{ left: pct(v.left, page.width), top: pct(v.top, page.height), width: pct(v.width, page.width), height: pct(v.height, page.height) }}
    >
      {field.kind === 'checkbox' || field.kind === 'radio' ? (
        <input
          type={field.kind}
          name={`page-${field.name}`}
          aria-label={field.widgets.length > 1 ? `${field.label}: ${widget.on}` : field.label}
          checked={value === widget.on}
          onChange={(e) => onChange(e.target.checked ? widget.on : '')}
          className="block size-full accent-accent"
        />
      ) : field.kind === 'list' ? (
        <div role="group" aria-label={field.label} className={`${fill} overflow-y-auto leading-tight`} style={{ fontSize }}>
          <Options field={field} value={value} onChange={onChange} name={`page-${field.name}`} className="flex items-center gap-[0.4em] px-[0.2em] [&>input]:size-[0.9em]" />
        </div>
      ) : (
        <>
          <ValueInput
            field={field}
            value={value}
            onChange={onChange}
            aria-label={field.label}
            aria-invalid={invalid || undefined}
            className={`${fill} appearance-none resize-none px-[0.15em] py-0`}
            style={{ fontSize, lineHeight: field.multiline ? 1.35 : undefined, textAlign: field.align }}
          />
          {/* Own arrow: Safari's built-in one squeezes out the text in small boxes. */}
          {field.kind === 'dropdown' && !field.editable && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-[0.3em] flex items-center bg-accent-soft text-slate-700" style={{ fontSize }}>
              ▾
            </span>
          )}
        </>
      )}
    </div>
  )
}

/** One field in the list beside the page, for keyboard, screen reader and phone. */
export function ListField({ field, id, value, onChange, problem, onFocus }: Common & { id: string; problem: FieldProblem | null; onFocus: () => void }) {
  const error = problem?.blocking ? problem.message : null
  const describe = [error && `${id}-error`, field.maxLength !== null && `${id}-max`].filter(Boolean).join(' ') || undefined
  const title = (
    <>
      {field.label}
      {field.required && <span className="font-normal text-slate-600"> (required)</span>}
    </>
  )
  const grouped = field.kind === 'radio' || field.kind === 'list' || (field.kind === 'checkbox' && field.widgets.length > 1)
  const row = 'flex items-center gap-2 py-1 text-sm break-words text-slate-800 [&>input]:size-4'

  if (field.readOnly) {
    const shown = chosen(value).map((v) => field.options.find((o) => o.value === v)?.label ?? v).join(', ')
    return (
      <div className="text-sm">
        <p className="font-medium break-words text-slate-900">{field.label}</p>
        <p className="whitespace-pre-wrap break-words text-slate-600">{shown || 'Empty'} (read-only)</p>
      </div>
    )
  }
  return (
    <div id={id} onFocus={onFocus} className="min-w-0 text-sm">
      {grouped ? (
        <fieldset aria-describedby={describe}>
          <legend className="font-medium break-words text-slate-900">{title}</legend>
          <Options field={field} value={value} onChange={onChange} name={`list-${field.name}`} className={row} />
          {chosen(value).length > 0 && (field.kind === 'radio' || (field.kind === 'list' && !field.multiSelect)) && (
            <button type="button" onClick={() => onChange(field.kind === 'list' ? [] : '')} aria-label={`Clear ${field.label}`} className="font-medium text-accent underline">
              Clear
            </button>
          )}
        </fieldset>
      ) : field.kind === 'checkbox' ? (
        <label className={`${row} font-medium`}>
          <input type="checkbox" checked={!!value} aria-required={field.required || undefined} onChange={(e) => onChange(e.target.checked ? field.widgets[0].on : '')} className="shrink-0 accent-accent" />
          <span className="min-w-0">{title}</span>
        </label>
      ) : (
        <>
          <label htmlFor={`${id}-input`} className="font-medium break-words text-slate-900">
            {title}
          </label>
          <ValueInput
            id={`${id}-input`}
            field={field}
            value={value}
            onChange={onChange}
            aria-invalid={!!error || undefined}
            aria-describedby={describe}
            className={`mt-1 block w-full rounded-lg border bg-white px-3 py-2 ${error ? 'border-red-600' : 'border-slate-300'}`}
          />
        </>
      )}
      {field.maxLength !== null && (
        <p id={`${id}-max`} className="mt-1 text-slate-600">
          {String(value).length} of {field.maxLength} characters
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}
