/** File name without extension, safe on Windows/macOS/Linux. */
export function baseName(fileName: string): string {
  const name = fileName
    .replace(/\.pdf$/i, '')
    // oxlint-disable-next-line no-control-regex -- strip control chars from file names
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
  return name || 'document'
}

/** e.g. outputName('Report.pdf', 'pages-1-3') → 'Report_pages-1-3.pdf' */
export const outputName = (source: string, label: string, ext = 'pdf') => `${baseName(source)}_${label}.${ext}`

/** Makes names unique (case-insensitive, as on Windows) by adding " (2)", " (3)" before the extension. */
export function uniqueNames(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const dot = name.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    let candidate = name
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`
    taken.add(candidate.toLowerCase())
    return candidate
  })
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
