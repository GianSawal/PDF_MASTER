import { useState } from 'react'
import { expand, parseRanges } from './ranges'

/** "All pages" or typed ranges. `pages` are 0-based and sorted; `error` says why there are none. */
export function usePageTarget(count: number) {
  const [target, setTarget] = useState<'all' | 'ranges'>('all')
  const [text, setText] = useState('')
  const ranges = parseRanges(text, count)
  const pages =
    target === 'all' ? Array.from({ length: count }, (_, i) => i) : ranges.ok ? [...new Set(ranges.ranges.flatMap(expand))].sort((a, b) => a - b).map((p) => p - 1) : []
  const error = target === 'ranges' && !ranges.ok ? ranges.error : null
  return { count, target, setTarget, text, setText, pages, error, key: `${target}|${text}` }
}
