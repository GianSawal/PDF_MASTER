import { useRef, useState } from 'react'
import { MAX_FILE_MB } from '../lib/loadPdf'
import { MAX_UPLOAD_BYTES } from '../lib/signature'

type Props = { onFiles: (files: File[]) => void; multiple?: boolean; compact?: boolean; kind?: 'pdf' | 'image' | 'office' }

/** Drop zone + button. Accepts any dropped file; the loader checks the content and rejects others with a clear message. */
export function FilePicker({ onFiles, multiple = true, compact = false, kind = 'pdf' }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const image = kind === 'image'
  const office = kind === 'office'
  const label = office ? 'Choose a file' : image ? 'Choose images' : multiple ? 'Choose PDF files' : 'Choose a PDF file'
  const take = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (files.length) onFiles(multiple ? files : files.slice(0, 1))
  }

  const hidden = (
    <input
      ref={input}
      type="file"
      accept={image ? 'image/png,image/jpeg,.png,.jpg,.jpeg' : office ? '.docx,.xlsx,.pptx' : 'application/pdf,.pdf'}
      multiple={multiple}
      hidden
      onChange={(e) => {
        take(e.target.files)
        e.target.value = '' // allow choosing the same file again
      }}
    />
  )

  if (compact) {
    return (
      <>
        <button type="button" onClick={() => input.current?.click()} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:border-accent hover:text-accent">
          {image ? '+ Add more images' : '+ Add more files'}
        </button>
        {hidden}
      </>
    )
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer.files)
      }}
      className={`flex flex-col items-center gap-4 rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
        over ? 'border-accent bg-accent-soft/40' : 'border-slate-300 bg-white'
      }`}
    >
      <button type="button" onClick={() => input.current?.click()} className="rounded-lg bg-accent px-6 py-3 font-medium text-white hover:bg-accent-hover">
        {label}
      </button>
      <p className="text-sm text-slate-600">
        or drop {multiple ? 'them' : 'it'} here · {image ? `PNG or JPG, up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB each` : `${office ? 'Word, Excel or PowerPoint (.docx, .xlsx, .pptx), ' : ''}up to ${MAX_FILE_MB} MB${office ? '' : ' per file'}`} · files stay on this device
      </p>
      {hidden}
    </div>
  )
}
