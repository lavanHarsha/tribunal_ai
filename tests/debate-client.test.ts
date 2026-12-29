import { afterEach, expect, it, vi } from 'vitest'
import { retryAgent, startDebate } from '../lib/debate-client'

afterEach(() => vi.unstubAllGlobals())

function mockStream(...chunks: Uint8Array[]) {
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })))
}

const encoder = new TextEncoder()
const part = { type: 'agent_chunk', agent: 'advocate', text: 'City 🌳' }
const end = { type: 'done' }

it('decodes split UTF-8, split JSON, batched events and a final line without newline', async () => {
  const bytes = encoder.encode([part, part, end].map(event => JSON.stringify(event)).join('\r\n'))
  const split = bytes.indexOf(0xf0) + 1
  mockStream(bytes.slice(0, 4), bytes.slice(4, split), bytes.slice(split))
  const events: unknown[] = []
  await startDebate('Fixture', event => events.push(event))
  expect(events).toEqual([part, part, end])
})

it.each(['', '{"type":"agent_sta', '{"type":"triage_start"}\n', 'oops\n{"type":"done"}\n'])(
  'reports a truncated or corrupt response (%s)', async text => {
    mockStream(encoder.encode(text))
    await expect(retryAgent('Fixture', 'critic', vi.fn())).rejects.toThrow(/stream.*retry/i)
  },
)

it('propagates event handler exceptions unchanged', async () => {
  mockStream(encoder.encode('{"type":"done"}\n'))
  const error = new Error('handler failed')
  await expect(startDebate('Fixture', () => { throw error })).rejects.toBe(error)
})

it('cancels an open body even when the transport ignores abort', async () => {
  const controller = new AbortController()
  const cancel = vi.fn()
  const response = new Response(new ReadableStream({ cancel }))
  vi.stubGlobal('fetch', async () => response)
  const result = startDebate('Fixture', vi.fn(), controller.signal)
  await vi.waitFor(() => expect(response.body?.locked).toBe(true))
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(cancel).toHaveBeenCalledOnce()
})
