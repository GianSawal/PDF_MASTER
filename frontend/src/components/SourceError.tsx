type Props = { name: string; message: string; onRetry?: () => void; onRemove: () => void }

/** Error shown in place of the affected file, with recovery actions beside it. */
export function SourceError({ name, message, onRetry, onRemove }: Props) {
  return (
    <div role="alert" className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-red-900">{name}</p>
        <p className="text-red-800">{message}</p>
      </div>
      <div className="flex gap-2">
        {onRetry && (
          <button type="button" onClick={onRetry} className="rounded-md border border-red-300 bg-white px-3 py-1.5 font-medium text-red-900 hover:bg-red-100">
            Try again
          </button>
        )}
        <button type="button" onClick={onRemove} className="rounded-md px-3 py-1.5 font-medium text-red-900 hover:bg-red-100">
          Remove
        </button>
      </div>
    </div>
  )
}
