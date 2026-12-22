import { expect, test } from 'vitest'
import { RELEASED_TOOLS, TOOLS, searchTools } from './registry'

test('unreleased tools are excluded from the directory', () => {
  const hidden = { ...TOOLS[0], slug: 'hidden', released: false }
  expect(RELEASED_TOOLS.every((t) => t.released)).toBe(true)
  expect(searchTools('', [...RELEASED_TOOLS, hidden].filter((t) => t.released))).not.toContain(hidden)
})

test('search matches name, description and keywords, all words required', () => {
  expect(searchTools('merge').map((t) => t.slug)).toEqual(['merge'])
  expect(searchTools('ROTATE').map((t) => t.slug)).toEqual(['organize'])
  expect(searchTools('combine pdfs').map((t) => t.slug)).toEqual(['merge'])
  expect(searchTools('pages').map((t) => t.slug)).toEqual(['merge', 'split', 'organize', 'compare', 'sign', 'watermark', 'pdf-to-images'])
  expect(searchTools('edit sign').map((t) => t.slug)).toEqual(['edit-text', 'sign', 'stamp', 'watermark', 'page-numbers', 'fill-forms'])
  expect(searchTools('confidential').map((t) => t.slug)).toEqual(['watermark', 'protect'])
  expect(searchTools('form').map((t) => t.slug)).toEqual(['fill-forms'])
  expect(searchTools('difference').map((t) => t.slug)).toEqual(['compare'])
  expect(searchTools('footer').map((t) => t.slug)).toEqual(['page-numbers'])
  expect(searchTools('jpg').map((t) => t.slug)).toEqual(['images-to-pdf', 'pdf-to-images'])
  expect(searchTools('ocr').map((t) => t.slug)).toEqual(['ocr'])
  expect(searchTools('docx').map((t) => t.slug)).toEqual(['office-to-pdf'])
  expect(searchTools('password').map((t) => t.slug)).toEqual(['protect', 'unlock'])
  expect(searchTools('typo').map((t) => t.slug)).toEqual(['edit-text'])
  expect(searchTools('zzz')).toEqual([])
  expect(searchTools('  ').length).toBe(RELEASED_TOOLS.length)
})
