import { describe, expect, test } from 'vitest'
import { formatRanges, formatSequence, parseRanges, planSplit } from './ranges'

describe('parseRanges', () => {
  test('accepts pages and ranges with loose spacing and dashes', () => {
    expect(parseRanges('1-3, 5,8 - 10', 10)).toEqual({
      ok: true,
      ranges: [{ start: 1, end: 3 }, { start: 5, end: 5 }, { start: 8, end: 10 }],
    })
    expect(parseRanges('2–4', 5)).toMatchObject({ ok: true, ranges: [{ start: 2, end: 4 }] })
    expect(parseRanges('1,,2,', 5)).toMatchObject({ ok: true, ranges: [{ start: 1, end: 1 }, { start: 2, end: 2 }] })
  })

  test.each([
    ['', /at least one page/],
    [' , ', /at least one page/],
    ['abc', /“abc” isn't a page or range/],
    ['1-2-3', /“1-2-3” isn't/],
    ['1.5', /“1.5” isn't/],
    ['-3', /“-3” isn't/],
    ['3-', /“3-” isn't/],
    ['0', /start at 1/],
    ['0-2', /start at 1/],
    ['5-3', /“5-3” is reversed. Did you mean 3-5\?/],
    ['11', /Page 11 doesn't exist. This PDF has 10 pages./],
    ['8-12', /Page 12 doesn't exist/],
  ])('rejects %j', (input, error) => {
    const r = parseRanges(input, 10)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(error)
  })

  test('singular page wording', () => {
    expect(parseRanges('2', 1)).toEqual({ ok: false, error: "Page 2 doesn't exist. This PDF has 1 page." })
  })
})

test('formatRanges compresses, sorts and dedupes', () => {
  expect(formatRanges([9, 1, 2, 3, 5, 8, 3])).toBe('1-3, 5, 8-9')
  expect(formatRanges([])).toBe('')
})

describe('planSplit', () => {
  test('ranges: one file per range, overlaps allowed and noted', () => {
    const plan = planSplit('ranges', '1-3, 3, 2-4', 5)
    expect(plan).toEqual({
      ok: true,
      outputs: [
        { label: 'pages-1-3', pages: [1, 2, 3] },
        { label: 'page-3', pages: [3] },
        { label: 'pages-2-4', pages: [2, 3, 4] },
      ],
      notes: ['Page 2-3 is in more than one range, so it appears in more than one file.'],
    })
  })

  test('every N: last chunk may be shorter', () => {
    const plan = planSplit('every', '2', 5)
    expect(plan.ok && plan.outputs.map((o) => o.pages)).toEqual([[1, 2], [3, 4], [5]])
    expect(plan.ok && plan.notes).toEqual([])
    expect(planSplit('every', '9', 5)).toMatchObject({ ok: true, notes: [/single file/] })
    expect(planSplit('every', '0', 5).ok).toBe(false)
    expect(planSplit('every', '1.5', 5).ok).toBe(false)
    expect(planSplit('every', 'x', 5).ok).toBe(false)
  })

  test('extract: one file, written order, duplicates kept once', () => {
    expect(planSplit('extract', '5, 1-2, 2', 5)).toEqual({
      ok: true,
      outputs: [{ label: 'pages-1-2_5', pages: [5, 1, 2] }],
      notes: ["Page 2 is listed more than once. It's included once."],
    })
    expect(planSplit('extract', '4', 5)).toMatchObject({ outputs: [{ label: 'page-4' }] })
    const many = planSplit('extract', Array.from({ length: 30 }, (_, i) => i * 2 + 1).join(','), 60)
    expect(many.ok && many.outputs[0].label).toBe('30-pages')
  })

  test('errors pass through', () => {
    expect(planSplit('ranges', '4-2', 5)).toMatchObject({ ok: false, error: /reversed/ })
  })
})

test('formatSequence keeps order and compresses ascending runs', () => {
  expect(formatSequence([1, 3, 2, 2, 4, 5, 6])).toBe('1, 3, 2, 2, 4-6')
  expect(formatSequence([3, 2, 1])).toBe('3, 2, 1')
  expect(formatSequence([])).toBe('')
})
