import { afterEach, expect, it, vi } from 'vitest'
import { applyEvent, beginRetry, openDebate, settle } from '../lib/debate-state'
import { loadHistory, saveDebate } from '../lib/history'
import { sanitizeVerdict } from '../lib/ai/judge'

const saved = {
  id: 'fixture', proposition: 'Question?', refined: 'Proposition', createdAt: 1,
  contents: { advocate: 'For', critic: 'Against', auditor: 'Old audit' },
  errors: { critic: 'Failed' }, verdict: sanitizeVerdict({ confidence: 1 }),
}

it('never presents an old verdict as current alongside an incomplete argument', () => {
  expect(openDebate(saved).record.verdict).toBeNull()
  expect(openDebate({ ...saved, errors: {} }).record.verdict).toEqual(saved.verdict)
})

afterEach(() => vi.unstubAllGlobals())

it.each(['advocate', 'critic', 'auditor'] as const)('invalidates only dependencies of %s', role => {
  const state = beginRetry(openDebate(saved), role)
  expect(state.record.verdict).toBeNull()
  expect(state.record.contents.auditor).toBe('')
  if (role !== 'advocate') expect(state.record.contents.advocate).toBe('For')
  if (role !== 'critic') expect(state.record.contents.critic).toBe('Against')
  expect(saved.contents.auditor).toBe('Old audit')
})

it('persists interrupted and successful attempts under the original history ID', () => {
  let storage = ''
  vi.stubGlobal('window', { localStorage: {
    getItem: () => storage, setItem: (_: string, value: string) => { storage = value },
  } })
  saveDebate(saved)
  let state = beginRetry(openDebate(loadHistory()[0]), 'critic')
  saveDebate(settle(state).record)
  expect(loadHistory()[0].verdict).toBeNull()
  state = applyEvent(state, { type: 'agent_chunk', agent: 'critic', text: 'Partial' })
  saveDebate(settle(state, 'Connection lost').record)
  expect(openDebate(loadHistory()[0]).statuses.critic).toBe('error')
  state = beginRetry(openDebate(loadHistory()[0]), 'critic')
  state = applyEvent(state, { type: 'agent_chunk', agent: 'critic', text: 'Updated' })
  state = applyEvent(state, { type: 'agent_complete', agent: 'critic' })
  saveDebate(settle(state).record)
  expect(loadHistory()).toEqual([expect.objectContaining({
    id: saved.id, createdAt: 1, refined: saved.refined,
    contents: { advocate: 'For', critic: 'Updated', auditor: '' },
    verdict: null, judgeError: 'Verdict out of date',
  })])
  expect(openDebate(loadHistory()[0]).statuses.critic).toBe('complete')
})
