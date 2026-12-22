import { expect, test } from 'vitest'
import { passwordProblem } from './password'

test('new passwords: length in characters and bytes, and stray spaces', () => {
  expect(passwordProblem('')).toMatch(/at least 8/)
  expect(passwordProblem('1234567')).toMatch(/at least 8/)
  expect(passwordProblem('12345678 ')).toMatch(/space/)
  expect(passwordProblem('ñ'.repeat(64))).toMatch(/too long/)
  expect(passwordProblem('two words ñ')).toBeNull()
})
