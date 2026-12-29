import { afterEach, expect, it, vi } from 'vitest'
import { POST as debate } from '../app/api/debate/route'
import { POST as retry } from '../app/api/debate/agent/route'
import { retryAgent, startDebate } from '../lib/debate-client'
import type { DebateEvent } from '../lib/ai/types'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('preserves the good side and skips dependent work until both arguments are complete', async () => {
  vi.stubEnv('GROQ_API_KEY', 'fixture')
  vi.stubEnv('NVIDIA_API_KEY', '')
  vi.stubEnv('GEMINI_API_KEY', '')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const data = 'data: {"choices":[{"delta":{"content":"argument"}}]}\n\n'
  const complete = () => new Response(data + 'data: [DONE]\n\n')
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"debate"}' } }] }))
    .mockResolvedValueOnce(complete())
    .mockResolvedValueOnce(new Response(data))
    .mockImplementation(complete)
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url === '/api/debate') return debate(new Request('http://localhost' + url, init))
    if (url === '/api/debate/agent') return retry(new Request('http://localhost' + url, init))
    return request(url, init)
  })
  const events: DebateEvent[] = []
  const signal = new AbortController().signal
  const prompt = 'Should libraries stay open late?'
  await startDebate(prompt, e => events.push(e), signal)
  expect(events).toContainEqual({ type: 'agent_complete', agent: 'advocate' })
  expect(events).toContainEqual(expect.objectContaining({ type: 'agent_error', agent: 'critic' }))
  expect(events).not.toContainEqual({ type: 'judge_start' })
  expect(events.at(-1)).toEqual({ type: 'done' })
  expect(request).toHaveBeenCalledTimes(3)

  events.length = 0
  await retryAgent(prompt, 'critic', e => events.push(e), signal)
  expect(events).toContainEqual({ type: 'agent_complete', agent: 'critic' })
  expect(request).toHaveBeenCalledTimes(4)
})

it('routes both sides, audits them, and sends the three current outputs to the Gemini judge', async () => {
  vi.stubEnv('GROQ_API_KEY', 'fixture')
  vi.stubEnv('NVIDIA_API_KEY', 'fixture')
  vi.stubEnv('GEMINI_API_KEY', 'fixture')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const hosts: string[] = []
  let auditPrompt = ''
  let judgePrompt = ''
  let scoreSchema
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url === '/api/debate') return debate(new Request('http://localhost' + url, init))
    const host = new URL(url).hostname
    hosts.push(host)
    const body = JSON.parse(String(init.body))
    if (host === 'generativelanguage.googleapis.com') {
      judgePrompt = body.contents[0].parts[0].text
      scoreSchema = body.generationConfig.responseSchema.properties.confidence
      const text = JSON.stringify({ verdict: 'Extend hours', confidence: 1 })
      return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }))
    }
    if (!body.stream) {
      const content = JSON.stringify({ intent: 'debate', refined: 'Extend library hours' })
      return Promise.resolve(Response.json({ choices: [{ message: { content } }] }))
    }
    const audit = body.messages[0].content.includes('You are the AUDITOR')
    if (audit) auditPrompt = body.messages[1].content
    const content = audit ? 'Check costs' : host === 'api.groq.com' ? 'More access' : 'Less funding'
    const data = JSON.stringify({ choices: [{ delta: { content } }] })
    return Promise.resolve(new Response('data: ' + data + '\n\ndata: [DONE]\n\n'))
  })
  const events: DebateEvent[] = []
  await startDebate('Should libraries stay open late?', event => events.push(event))
  expect(hosts).toEqual(['api.groq.com', 'api.groq.com', 'integrate.api.nvidia.com', 'api.groq.com', 'generativelanguage.googleapis.com'])
  for (const text of ['Extend library hours', 'More access', 'Less funding']) {
    expect(auditPrompt).toContain(text)
    expect(judgePrompt).toContain(text)
  }
  expect(judgePrompt).toContain('Check costs')
  expect(scoreSchema).toMatchObject({ minimum: 0, maximum: 100 })
  expect(events.at(-2)).toMatchObject({ type: 'judge_complete', verdict: { confidence: 1 } })
  expect(events.at(-1)).toEqual({ type: 'done' })
})
