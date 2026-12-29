/**
 * Shared contracts for the TRIBUNAL debate system.
 * These types are consumed by both the server orchestration layer and the
 * browser client so the UI never needs to know about Gemini specifics.
 */

export type Role = 'advocate' | 'critic' | 'auditor'

export const ROLES: readonly Role[] = ['advocate', 'critic', 'auditor'] as const

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}

/** Shared by live verdicts and v1 browser history. */
export function readConfidence(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value : null
}

/** Structured, validated output produced by the Judge. */
export type JudgeVerdict = {
  winner: Role | 'draw'
  /** Judge model's estimate on a 0–100 scale, when available. */
  confidence: number | null
  /** Short headline verdict (a few words) shown as the Judge's title. */
  verdict: string
  /** The proper synthesis: a clear 3-5 sentence summary shown first. */
  summary: string
  /** The Judge's own reasoned takeaways, revealed below the summary. */
  keyPoints: string[]
  strongestArgument: string
  weakestArgument: string
  keyDisagreement: string
  factualConcerns: string[]
}

/**
 * Generic stream events sent from the API to the browser.
 * The frontend consumes these without any knowledge of the model layer.
 */
export type DebateEvent =
  | { type: 'triage_start' }
  | { type: 'proposition_ready'; original: string; refined: string; title: string }
  | { type: 'chat_reply'; message: string; suggestions: string[] }
  | { type: 'agent_start'; agent: Role }
  | { type: 'agent_chunk'; agent: Role; text: string }
  | { type: 'agent_complete'; agent: Role }
  | { type: 'agent_error'; agent: Role; message: string }
  | { type: 'judge_start' }
  | { type: 'judge_complete'; verdict: JudgeVerdict }
  | { type: 'judge_error'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done' }

/** A complete or interrupted debate persisted to browser history. */
export type SavedDebate = {
  id: string
  proposition: string
  refined?: string
  judgeError?: string
  createdAt: number
  contents: Record<Role, string>
  errors: Partial<Record<Role, string>>
  verdict: JudgeVerdict | null
}
