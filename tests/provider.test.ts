import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateJson, streamText } from '../lib/ai/provider'
import { GROQ_MODEL, NVIDIA_MODEL } from '../lib/ai/config'
import { readUserApiKey, requireAnyApiKey } from '../lib/ai/http'

const request = vi.fn<typeof fetch>()
const partial = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'
const fail = (status = 429) => Response.json({ error: { message: 'fixture' } }, { status })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('GROQ_API_KEY', 'fixture')
  vi.stubEnv('NVIDIA_API_KEY', 'fixture')
  vi.stubEnv('GEMINI_API_KEY', '')
  vi.stubGlobal('fetch', request.mockReset())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each(['stream', 'json'])('%s provider', mode => {
  const success = () => mode === 'stream'
    ? new Response(partial + 'data: [DONE]\n\n')
    : Response.json({ choices: [{ message: { content: '"hello"' } }] })

  async function call(options = {}) {
    const opts = { systemInstruction: 'fixture', prompt: 'test', ...options }
    if (mode === 'json') return generateJson(opts)
    let text = ''
    for await (const chunk of streamText(opts)) text += chunk
    return text
  }

  it.each([true, false])('caps persistent 429s with alternative=%s', async alternative => {
    if (!alternative) vi.stubEnv('NVIDIA_API_KEY', '')
    request.mockImplementation(async () => fail())
    const result = vi.fn()
    void call().then(result, result)
    // A finite advance also catches recursive implementations without hanging the test.
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(3)
    expect(result).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 429 }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reserves the last attempt for a distinct provider with its own model', async () => {
    request.mockImplementation(async url => String(url).includes('groq') ? success() : fail())
    const result = call({ role: 'critic', model: 'custom-critic' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toBe('hello')
    expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model))
      .toEqual(['custom-critic', 'custom-critic', GROQ_MODEL])
  })

  it('uses the actual available model when the preferred key is absent', async () => {
    vi.stubEnv('GROQ_API_KEY', '')
    request.mockResolvedValueOnce(success())
    await call({ role: 'advocate', model: 'groq-only' })
    expect(JSON.parse(String(request.mock.calls[0][1]?.body)).model).toBe(NVIDIA_MODEL)
    expect(requireAnyApiKey(null)).toBeNull()
  })

  it.each([400, 401, 403])('does not retry HTTP %i', async status => {
    request.mockResolvedValueOnce(fail(status))
    await expect(call()).rejects.toMatchObject({ status })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending backoff', async () => {
    request.mockImplementation(async () => fail(503))
    const controller = new AbortController()
    const result = call({ abortSignal: controller.signal }).catch(e => e)
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(1)
    expect(await result).toMatchObject({ name: 'AbortError' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps user-supplied keys on Gemini, including SDK retries', async () => {
    request.mockImplementation(async () => fail())
    const result = call({ apiKey: 'synthetic-test-only', role: 'critic' }).catch(e => e)
    await vi.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(3)
    expect(request.mock.calls.every(([url]) => String(url).includes('generativelanguage.googleapis.com'))).toBe(true)
    expect(await result).toMatchObject({ status: 429 })
  })

  it('accepts a complete response from the Gemini SDK', async () => {
    const text = mode === 'stream' ? 'hello' : '"hello"'
    const data = { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }
    request.mockResolvedValueOnce(mode === 'stream'
      ? new Response('data: ' + JSON.stringify(data) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
      : Response.json(data))
    const result = call({ apiKey: 'synthetic-test-only' }).catch(e => e)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toBe('hello')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each(['fetch', 'read'])('cancels during %s without retrying', async phase => {
    request.mockImplementation(() => phase === 'fetch'
      ? new Promise<Response>(() => {})
      : Promise.resolve(new Response(new ReadableStream())))
    const controller = new AbortController()
    const result = call({ abortSignal: controller.signal }).catch(e => e)
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(await result).toMatchObject({ name: 'AbortError' })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('bounds a stalled response body', async () => {
    request.mockResolvedValueOnce(new Response(new ReadableStream()))
    const result = vi.fn()
    void call().catch(result)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(result).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'TimeoutError' }))
    expect(request).toHaveBeenCalledTimes(1)
  })
})

it('rejects malformed BYOK instead of falling through to server credentials', () => {
  const req = new Request('http://localhost/', { headers: { 'x-gemini-api-key': 'short' } })
  expect(requireAnyApiKey(readUserApiKey(req))?.status).toBe(400)
})

it('leaves partial text incomplete without replay on an early EOF', async () => {
  request.mockImplementation(async () => new Response(partial))
  const chunks: string[] = []
  async function read() {
    for await (const chunk of streamText({ systemInstruction: '', prompt: '' })) chunks.push(chunk)
  }
  await expect(read()).rejects.toThrow()
  expect(chunks).toEqual(['hello'])
  expect(request).toHaveBeenCalledTimes(1)
})
