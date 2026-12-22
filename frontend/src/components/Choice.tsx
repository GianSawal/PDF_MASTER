/** A row of radio buttons. */
export function Choice<T extends string>(props: {
  legend: string
  name: string
  choices: { id: T; label: string }[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean
  note?: string
}) {
  return (
    <fieldset disabled={props.disabled} className="flex flex-col gap-2 disabled:opacity-60">
      <legend className="mb-2 font-semibold text-slate-900">{props.legend}</legend>
      <div className="flex flex-wrap gap-2">
        {props.choices.map((c) => (
          <label
            key={c.id}
            className={`flex cursor-pointer items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm has-focus-visible:outline-2 has-focus-visible:outline-accent ${
              props.value === c.id ? 'border-accent ring-1 ring-accent' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <input type="radio" name={props.name} value={c.id} checked={props.value === c.id} onChange={() => props.onChange(c.id)} className="accent-accent" />
            {c.label}
          </label>
        ))}
      </div>
      {props.note && <p className="text-sm text-slate-600">{props.note}</p>}
    </fieldset>
  )
}
