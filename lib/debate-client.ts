'use client'

import type { DebateEvent, Role } from './ai/types'

export type EventHandler = (event: DebateEvent) => void

/** Header used to forward a user's own Gemini key (BYOK). Mirrors the server. */
const BYOK_HEADER = 'x-gemini-api-key'

/** The two partisan arguments sent back when retrying the Auditor. */
export type PeerContext = { advocate?: string; critic?: string }

/** Reads an NDJSON response body and dispatches each parsed event. */
async function consume(res: Response, onEvent: EventHandler, signal?: AbortSignal): Promise<void> {
  const interrupted = () => new Error('Debate stream ended unexpectedly. Please retry.')
  if (!res.body) throw interrupted()
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  let buffer = ''
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read().catch(() => {
        signal?.throwIfAborted()
        throw interrupted()
      })
      signal?.throwIfAborted()
      try {
        buffer += decoder.decode(value, { stream: !done })
      } catch {
        throw interrupted()
      }
      const lines = buffer.split('\n')
      buffer = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        let event: DebateEvent
        try {
          event = JSON.parse(line)
        } catch {
          throw interrupted()
        }
        if (typeof event?.type !== 'string') throw interrupted()
        signal?.throwIfAborted()
        onEvent(event)
        if (event.type === 'done') return
      }
      if (done) throw interrupted()
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}

async function post(
  url: string,
  body: unknown,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers[BYOK_HEADER] = apiKey

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    let message = `Request failed (${res.status}).`
    try {
      const data = (await res.json()) as { error?: unknown }
      if (typeof data?.error === 'string') message = data.error
    } catch {
      /* non-JSON error body; keep the generic message */
    }
    throw new Error(message)
  }
  return res
}

/** Starts a full debate (intake, two sides, auditor, then the Judge). */
export async function startDebate(
  proposition: string,
  onEvent: EventHandler,
  signal?: AbortSignal,
  apiKey?: string,
): Promise<void> {
  const res = await post('/api/debate', { proposition }, signal, apiKey)
  await consume(res, onEvent, signal)
}

/** Re-runs a single agent after a failure. */
export async function retryAgent(
  proposition: string,
  agent: Role,
  onEvent: EventHandler,
  signal?: AbortSignal,
  apiKey?: string,
  context?: PeerContext,
): Promise<void> {
  const res = await post('/api/debate/agent', { proposition, agent, context }, signal, apiKey)
  await consume(res, onEvent, signal)
}
