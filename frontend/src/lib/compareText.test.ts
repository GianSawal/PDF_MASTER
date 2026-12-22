import { describe, expect, it } from 'vitest'
import { comparePage, compareWords, wordsOf, type Word } from './compareText'

const w = (text: string): Word[] => wordsOf(text.split('\n').map((str) => ({ str, hasEOL: true })))
const diff = (a: string, b: string) => compareWords(w(a), w(b))
const changes = (a: string, b: string) => diff(a, b).segments.flatMap((s) => (s.kind === 'change' ? [[s.removed, s.added]] : []))

describe('wordsOf', () => {
  it('joins pieces of one line, splits on spaces and line ends', () => {
    const words = wordsOf([{ str: 'Memo', hasEOL: false }, { str: 'randum ', hasEOL: false }, { str: 'No. 5', hasEOL: true }, { str: 'Date', hasEOL: false }])
    expect(words.map((x) => x.text)).toEqual(['Memorandum', 'No.', '5', 'Date'])
    expect(words.map((x) => x.eol)).toEqual([false, false, true, true])
    expect(wordsOf([{ str: ' ', hasEOL: true }])).toEqual([])
  })
  it('keeps texts drawn in different places apart, but not the pieces of one word', () => {
    const at = (str: string, x: number, y: number, width: number) => ({ str, hasEOL: false, transform: [10, 0, 0, 10, x, y], width })
    const words = (...items: ReturnType<typeof at>[]) => wordsOf(items).map((x) => x.text)
    expect(words(at('appearance', 50, 345, 50), at('Peña', 201, 765, 22))).toEqual(['appearance', 'Peña'])
    expect(words(at('Memo', 50, 700, 24), at('randum', 74.2, 700, 30))).toEqual(['Memorandum'])
    expect(words(at('m', 50, 700, 8), at('2', 58, 703.5, 4))).toEqual(['m2'])
    const up = (str: string, y: number) => ({ str, hasEOL: false, transform: [0, 10, -10, 0, 50, y], width: 24 }) // text running upwards
    expect(wordsOf([up('Memo', 100), up('randum', 124)]).map((x) => x.text)).toEqual(['Memorandum'])
  })
  it('ligatures, combined accents and soft hyphens equal plain letters', () => {
    expect(w('of\uFB01ce Pen\u0303a co\u00ADop').map((x) => x.text)).toEqual(['office', 'Peña', 'coop'])
  })
})

describe('compareWords', () => {
  it('identical and empty', () => {
    expect(diff('one two', 'one two')).toEqual({ segments: [{ kind: 'same', text: 'one two' }], changes: 0, added: 0, removed: 0 })
    expect(diff('', '')).toEqual({ segments: [], changes: 0, added: 0, removed: 0 })
  })
  it('added, removed and changed words', () => {
    expect(changes('the budget is final', 'the total budget is final')).toEqual([['', 'total']])
    expect(changes('the total budget is final', 'the budget is final')).toEqual([['total', '']])
    expect(diff('pay ₱1,500 on Monday', 'pay ₱2,500 on Friday morning')).toMatchObject({ changes: 2, removed: 2, added: 3 })
    expect(changes('pay ₱1,500 on Monday', 'pay ₱2,500 on Friday morning')).toEqual([['₱1,500', '₱2,500'], ['Monday', 'Friday morning']])
  })
  it('case and punctuation count as changes', () => {
    expect(changes('Shall pay.', 'shall pay')).toEqual([['Shall pay.', 'shall pay']])
  })
  it('reflowed lines are equal, also when a word is hyphenated at the line end', () => {
    expect(diff('one two three\nfour five', 'one two\nthree four\nfive').changes).toBe(0)
    expect(diff('all infor-\nmation here', 'all information\nhere').changes).toBe(0)
    expect(diff('a well-\nknown rule', 'a well-known rule').changes).toBe(0)
    expect(changes('please resign now', 'please re-sign now')).toEqual([['resign', 're-sign']]) // a real hyphen is a change
    expect(w('January -\nmarch 10-\n12').map((x) => x.text)).toEqual(['January', '-', 'march', '10-', '12'])
  })
  it('shows the revised text in its own lines, and every word exactly once', () => {
    const { segments } = diff('a b\nc d e', 'a b c\nx e f')
    expect(segments).toEqual([{ kind: 'same', text: 'a b c' }, { kind: 'change', removed: 'd', added: 'x' }, { kind: 'same', text: 'e' }, { kind: 'change', removed: '', added: 'f' }])
  })
  it('long pages with nothing in common finish quickly', () => {
    const many = (p: string) => Array.from({ length: 6000 }, (_, i) => p + i).join(' ')
    const t = performance.now()
    expect(diff(many('a'), many('b'))).toMatchObject({ changes: 1, removed: 6000, added: 6000 })
    expect(performance.now() - t).toBeLessThan(5000)
  }, 10_000)
})

describe('comparePage', () => {
  it('flags pages without text and pages only one file has', () => {
    expect(comparePage(0, [], [])).toMatchObject({ side: 'both', noText: ['original', 'revised'], changes: 0 })
    expect(comparePage(0, w('text'), [])).toMatchObject({ noText: ['revised'], changes: 1, removed: 1 })
    expect(comparePage(3, null, w('new page'))).toMatchObject({ page: 3, side: 'revised', changes: 0, segments: [{ kind: 'same', text: 'new page' }] })
    expect(comparePage(3, w('old page'), null)).toMatchObject({ side: 'original' })
  })
})
