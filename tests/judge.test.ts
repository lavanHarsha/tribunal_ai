import { afterEach, expect, it, vi } from 'vitest'
import { sanitizeVerdict } from '../lib/ai/judge'
import { loadHistory } from '../lib/history'

afterEach(() => vi.unstubAllGlobals())

it.each([0, 0.45, 1, 2, 50, 85.7, 100])('keeps %s on the original scale', confidence => {
  expect(sanitizeVerdict({ confidence }).confidence).toBe(confidence)
})

it.each(['invalid', '1', null, undefined, false, -1, 100.1, NaN, Infinity])('marks %s unavailable', confidence => {
  expect(sanitizeVerdict({ confidence }).confidence).toBeNull()
})

it('reads old numeric scores without rescaling or coercing invalid records', () => {
  const records = [1, 50.4, 100, '50', null].map((confidence, id) => ({
    id: String(id), proposition: 'Test', contents: { advocate: 'A', critic: 'C', auditor: 'B' },
    errors: {}, verdict: { confidence, verdict: 'Saved' },
  }))
  vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify(records) } })
  expect(loadHistory().map(entry => entry.verdict?.confidence)).toEqual([1, 50.4, 100, null, null])
})
