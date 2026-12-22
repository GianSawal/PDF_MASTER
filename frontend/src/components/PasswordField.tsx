type Props = { id: string; label: string; value: string; onChange: (value: string) => void; shown: boolean; hint?: string; error?: boolean; isNew?: boolean }

/** `isNew` keeps the browser from filling in a saved password. */
export function PasswordField({ id, label, value, onChange, shown, hint, error, isNew }: Props) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={id}
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={isNew ? 'new-password' : 'off'}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={127}
        aria-invalid={error}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 ${error ? 'border-red-400' : 'border-slate-300'}`}
      />
      {hint && (
        <p id={`${id}-hint`} aria-live="polite" className={`mt-1 text-sm ${error ? 'text-red-700' : 'text-slate-600'}`}>
          {hint}
        </p>
      )}
    </div>
  )
}

export function ShowPassword({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
  return (
    <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={shown} onChange={(e) => onChange(e.target.checked)} className="accent-accent" />
      Show password
    </label>
  )
}
