import { unzipSync } from 'fflate'
import { expect, test } from 'vitest'
import { zip } from './download'
import { baseName, outputName, uniqueNames } from './names'

test('baseName strips extension and unsafe characters', () => {
  expect(baseName('Report Q3.PDF')).toBe('Report Q3')
  expect(baseName('a/b:c*?.pdf')).toBe('a_b_c__')
  expect(baseName('...pdf')).toBe('document')
  expect(baseName('.pdf')).toBe('document')
  expect(baseName('x'.repeat(200) + '.pdf')).toHaveLength(80)
})

test('outputName is descriptive', () => {
  expect(outputName('Memo 12.pdf', 'pages-1-3')).toBe('Memo 12_pages-1-3.pdf')
})

test('uniqueNames resolves collisions case-insensitively', () => {
  expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'b'])).toEqual(['a.pdf', 'A (2).pdf', 'a (3).pdf', 'b'])
})

test('zip keeps every file even when names collide', () => {
  const files = unzipSync(zip([
    { name: 'x.pdf', data: new Uint8Array([1]) },
    { name: 'x.pdf', data: new Uint8Array([2]) },
  ]))
  expect(Object.keys(files)).toEqual(['x.pdf', 'x (2).pdf'])
  expect(files['x (2).pdf']).toEqual(new Uint8Array([2]))
})
