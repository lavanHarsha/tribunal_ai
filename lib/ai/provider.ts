import { Type, type Schema } from '@google/genai'
import type { Role } from './types'
import {
  AGENT_MAX_OUTPUT_TOKENS,
  AGENT_TEMPERATURE,
  GEMINI_MODEL,
  GROQ_MODEL,
  JUDGE_MAX_OUTPUT_TOKENS,
  JUDGE_TEMPERATURE,
  MAX_PROVIDER_REQUESTS,
  PROVIDER_DEADLINE_MS,
  NVIDIA_MODEL,
  RETRY_BASE_DELAY_MS,
  TRIAGE_MAX_OUTPUT_TOKENS,
  TRIAGE_TEMPERATURE,
  getGeminiApiKey,
  getGroqApiKey,
  getNvidiaApiKey,
} from './config'
import {
  getClient as getGeminiClient,
  MissingApiKeyError as MissingGeminiApiKeyError,
} from './gemini'

export type ProviderType = 'groq' | 'nvidia' | 'gemini'

export type AgentStage = Role | 'judge' | 'triage'

/** Default provider mapping per agent stage in default mode. */
export const ROLE_PROVIDER_MAP: Record<AgentStage, ProviderType> = {
  advocate: 'groq',
  auditor: 'groq',
  critic: 'nvidia',
  judge: 'gemini',
  triage: 'groq',
}

export class MissingProviderApiKeyError extends Error {
  providerName: string
  envVar: string
  constructor(providerName: string, envVar: string) {
    super(`Server is missing ${envVar} for ${providerName}.`)
    this.name = 'MissingProviderApiKeyError'
    this.providerName = providerName
    this.envVar = envVar
  }
}

export class ProviderHttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ProviderHttpError'
    this.status = status
  }
}

export type StreamOptions = {
  systemInstruction: string
  prompt: string
  temperature?: number
  maxOutputTokens?: number
  abortSignal?: AbortSignal
  model?: string
  /** Optional BYOK key; triggers BYOK mode for Gemini when present. */
  apiKey?: string | null
  /** Agent stage to automatically resolve provider in default mode. */
  role?: AgentStage
  /** Explicit provider override if role is not supplied. */
  provider?: ProviderType
}

export type JsonOptions = StreamOptions & { schema?: Schema }

type AnyError = { status?: number; statusCode?: number; name?: string; message?: string }

function statusOf(err: unknown): number | undefined {
  if (err instanceof ProviderHttpError) return err.status
  const e = err as AnyError
  return e?.status ?? e?.statusCode
}

function isAbort(err: unknown): boolean {
  const e = err as AnyError
  return e?.name === 'AbortError' || /abort/i.test(e?.message ?? '')
}

function isRetryable(err: unknown): boolean {
  if (isAbort(err)) return false
  const status = statusOf(err)
  if (status === undefined) return true // Network/connection issue
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export function redactKeys(text: string): string {
  if (!text) return ''
  return text
    .replace(/(AIzaSy[A-Za-z0-9_-]{33}|gsk_[A-Za-z0-9]{40,}|nvapi-[A-Za-z0-9_-]{40,})/gi, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9_.-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/(x-gemini-api-key:\s*)[^\s,]+/gi, '$1[REDACTED_HEADER]')
}

const DEBUG = process.env.NODE_ENV !== 'production'
function logFailure(provider: string, context: string, err: unknown) {
  if (!DEBUG) return
  // Provider messages may echo prompt text or credentials.
  console.warn(`[tribunal] ${provider}:${context} status=${statusOf(err) ?? 'n/a'}`)
}

/** User-friendly public error messages (never exposing keys or raw auth data). */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof MissingProviderApiKeyError || err instanceof MissingGeminiApiKeyError) {
    return err.message
  }
  if (err instanceof Error && err.name === 'TimeoutError') return 'Provider timed out. Please retry.'
  if (isAbort(err)) return 'Request cancelled.'
  const status = statusOf(err)
  if (status === 401 || status === 403) return 'Provider rejected the API key (unauthorized).'
  if (status === 404) return 'Provider could not find the requested model.'
  if (status === 429) return 'Provider is rate limiting requests. Please try again shortly.'
  if (status && status >= 500) return 'Provider service is temporarily unavailable.'
  if (status && status >= 400) return 'Provider could not process the request.'
  return 'Provider response was interrupted or invalid. Please retry.'
}

type Target = { provider: ProviderType; apiKey: string; model: string }
type Routing = Pick<StreamOptions, 'apiKey' | 'role' | 'provider' | 'model'>

function resolveTargets(opts: Routing): Target[] {
  const byok = opts.apiKey?.trim()
  if (byok) return [{ provider: 'gemini', apiKey: byok, model: opts.model || GEMINI_MODEL }]

  const preferred = opts.provider ?? (opts.role ? ROLE_PROVIDER_MAP[opts.role] : 'groq')
  const keys = { groq: getGroqApiKey(), nvidia: getNvidiaApiKey(), gemini: getGeminiApiKey() }
  const models = { groq: GROQ_MODEL, nvidia: NVIDIA_MODEL, gemini: GEMINI_MODEL }
  const targets: Target[] = []
  for (const provider of new Set<ProviderType>([preferred, 'groq', 'nvidia', 'gemini'])) {
    const apiKey = keys[provider]
    if (!apiKey) continue
    const model = provider === preferred && opts.model ? opts.model : models[provider]
    targets.push({ provider, apiKey, model })
  }
  if (!targets.length) throw new MissingProviderApiKeyError('API Provider', 'GROQ_API_KEY / NVIDIA_API_KEY / GEMINI_API_KEY')
  return targets
}

export function resolveTarget(opts: Routing): Target {
  return resolveTargets(opts)[0]
}

const OPENAI_ENDPOINTS: Record<'groq' | 'nvidia', string> = {
  groq: 'https://api.groq.com/openai/v1',
  nvidia: 'https://integrate.api.nvidia.com/v1',
}

// Some clients stop observing the fetch signal once headers arrive. Bound every
// pending iterator read as well, even when the underlying transport hangs.
function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
    if (signal.aborted) cancel()
  })
}

/** One budget per logical call. JSON yields just once, after parsing succeeds. */
async function* withRetries<T>(
  opts: StreamOptions,
  request: (target: Target, signal: AbortSignal) => AsyncGenerator<T>,
): AsyncGenerator<T> {
  const [primary, alternative] = resolveTargets(opts)
  const deadline = new AbortController()
  const signal = opts.abortSignal ? AbortSignal.any([opts.abortSignal, deadline.signal]) : deadline.signal
  const timer = setTimeout(() => deadline.abort(new DOMException('Provider timed out.', 'TimeoutError')), PROVIDER_DEADLINE_MS)
  let target = primary
  let emitted = false
  try {
    for (let attempt = 1; attempt <= MAX_PROVIDER_REQUESTS; attempt++) {
      signal.throwIfAborted()
      const response = request(target, signal)
      try {
        for (;;) {
          const chunk = await abortable(response.next(), signal)
          signal.throwIfAborted()
          if (chunk.done) return
          emitted = true
          yield chunk.value
          signal.throwIfAborted()
        }
      } catch (err) {
        signal.throwIfAborted()
        logFailure(target.provider, `attempt-${attempt}`, err)
        if (emitted || !isRetryable(err) || attempt === MAX_PROVIDER_REQUESTS) throw err
        if (attempt === MAX_PROVIDER_REQUESTS - 1 && alternative) target = alternative
        await delay(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), signal)
      } finally {
        void response.return(undefined).catch(() => {})
      }
    }
  } finally {
    clearTimeout(timer)
  }
}

async function chat(target: Target, opts: StreamOptions, signal: AbortSignal, stream: boolean) {
  if (target.provider === 'gemini') throw new Error('Expected a chat provider.')
  const system = stream ? opts.systemInstruction :
    `${opts.systemInstruction}\n\nIMPORTANT: Respond strictly with raw valid JSON matching the requested structure. Do not wrap in markdown or add explanations.`
  const res = await fetch(`${OPENAI_ENDPOINTS[target.provider]}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${target.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: target.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: opts.prompt }],
      temperature: opts.temperature ?? (stream ? AGENT_TEMPERATURE : TRIAGE_TEMPERATURE),
      max_tokens: opts.maxOutputTokens ?? (stream ? AGENT_MAX_OUTPUT_TOKENS : TRIAGE_MAX_OUTPUT_TOKENS),
      stream,
      ...(!stream && target.provider === 'groq' ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal,
  })
  if (!res.ok) {
    void res.body?.cancel().catch(() => {})
    throw new ProviderHttpError(res.status, `HTTP ${res.status}`)
  }
  return res
}

export function streamText(opts: StreamOptions): AsyncGenerator<string> {
  return withRetries(opts, async function* (target, signal) {
    let received = false
    if (target.provider === 'gemini') {
      const stream = await getGeminiClient(target.apiKey).models.generateContentStream({
        model: target.model,
        contents: opts.prompt,
        config: {
          systemInstruction: opts.systemInstruction,
          temperature: opts.temperature ?? AGENT_TEMPERATURE,
          maxOutputTokens: opts.maxOutputTokens ?? AGENT_MAX_OUTPUT_TOKENS,
          abortSignal: signal,
        },
      })
      let finished = false
      for await (const chunk of stream) {
        const text = chunk.text
        if (text) {
          received = true
          yield text
        }
        if (chunk.candidates?.[0]?.finishReason === 'STOP') finished = true
      }
      if (received && finished) return
      throw new Error('Incomplete Gemini response.')
    }

    const res = await chat(target, opts, signal, true)
    if (!res.body) throw new Error('Empty provider response.')
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const cancel = () => { void reader.cancel().catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      for (;;) {
        const { done, value } = await reader.read()
        buffer += decoder.decode(value, { stream: !done })
        const lines = buffer.split('\n')
        buffer = done ? '' : lines.pop()!
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (data === '[DONE]') {
            if (!received) throw new Error('Empty provider stream.')
            return
          }
          const event = JSON.parse(data)
          const choice = event.choices?.[0]
          if (event.error || (choice?.finish_reason && choice.finish_reason !== 'stop')) {
            throw new Error('Provider stopped early.')
          }
          const text = choice?.delta?.content
          if (text) {
            received = true
            yield text
          }
        }
        if (done) throw new Error('Incomplete provider stream.')
      }
    } finally {
      signal.removeEventListener('abort', cancel)
      cancel()
      reader.releaseLock()
    }
  })
}

function cleanJsonResponse(text: string): string {
  let trimmed = text.trim()
  if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim()
  }
  return trimmed
}

export async function generateJson<T = unknown>(opts: JsonOptions): Promise<T> {
  const result = withRetries(opts, async function* (target, signal) {
    let text: string | undefined
    if (target.provider === 'gemini') {
      const response = await getGeminiClient(target.apiKey).models.generateContent({
        model: target.model,
        contents: opts.prompt,
        config: {
          systemInstruction: opts.systemInstruction,
          temperature: opts.temperature ?? JUDGE_TEMPERATURE,
          maxOutputTokens: opts.maxOutputTokens ?? JUDGE_MAX_OUTPUT_TOKENS,
          responseMimeType: 'application/json',
          responseSchema: opts.schema,
          abortSignal: signal,
        },
      })
      text = response.text
    } else {
      const res = await chat(target, opts, signal, false)
      const data = await res.json()
      text = data?.choices?.[0]?.message?.content
    }
    if (!text) throw new Error('Empty JSON response.')
    yield JSON.parse(cleanJsonResponse(text)) as T
  })
  for await (const value of result) return value
  throw new Error('No JSON response.')
}

export { Type }
