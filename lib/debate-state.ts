import { ROLES, type DebateEvent, type Role, type SavedDebate } from './ai/types'

export type Status = 'idle' | 'analyzing' | 'generating' | 'complete' | 'error'
export type DebateState = {
  record: SavedDebate
  statuses: Record<Role, Status>
  judging: boolean
}

export function createDebate(id: string, proposition: string): DebateState {
  return {
    record: {
      id, proposition, createdAt: Date.now(), verdict: null, errors: {},
      contents: { advocate: '', critic: '', auditor: '' },
    },
    statuses: { advocate: 'idle', critic: 'idle', auditor: 'idle' },
    judging: false,
  }
}

export function openDebate(record: SavedDebate): DebateState {
  const status = (role: Role): Status =>
    record.errors[role] || !record.contents[role]?.trim() ? 'error' : 'complete'
  const statuses = { advocate: status('advocate'), critic: status('critic'), auditor: status('auditor') }
  // Older versions sometimes judged partial arguments. Keep the text, but
  // only show a saved verdict when every input is present and complete.
  const incomplete = ROLES.some(role => statuses[role] === 'error')
  return {
    record: record.verdict && incomplete ? { ...record, verdict: null, judgeError: 'Verdict out of date' } : record,
    statuses,
    judging: false,
  }
}

export function beginRetry(state: DebateState, role: Role): DebateState {
  const contents = { ...state.record.contents, [role]: '' }
  const errors = { ...state.record.errors }
  delete errors[role]
  const statuses = { ...state.statuses, [role]: 'analyzing' }
  if (role !== 'auditor') {
    contents.auditor = ''
    errors.auditor = 'Run the Auditor again after both arguments are complete.'
    statuses.auditor = 'error'
  }
  return {
    record: { ...state.record, contents, errors, verdict: null, judgeError: 'Verdict out of date' },
    statuses,
    judging: false,
  }
}

export function applyEvent(state: DebateState, event: DebateEvent): DebateState {
  const { record, statuses } = state
  switch (event.type) {
    case 'proposition_ready':
      return {
        ...state, record: { ...record, refined: event.refined },
        statuses: { advocate: 'analyzing', critic: 'analyzing', auditor: 'analyzing' },
      }
    case 'agent_start':
      return { ...state, statuses: { ...statuses, [event.agent]: 'analyzing' } }
    case 'agent_chunk':
      return {
        ...state,
        statuses: { ...statuses, [event.agent]: 'generating' },
        record: { ...record, contents: {
          ...record.contents, [event.agent]: (record.contents[event.agent] ?? '') + event.text,
        } },
      }
    case 'agent_complete':
      return { ...state, statuses: { ...statuses, [event.agent]: 'complete' } }
    case 'agent_error':
      return {
        ...state,
        statuses: { ...statuses, [event.agent]: 'error' },
        record: { ...record, errors: { ...record.errors, [event.agent]: event.message } },
      }
    case 'judge_start':
      return { ...state, judging: true }
    case 'judge_complete':
      if (!ROLES.every(role => statuses[role] === 'complete')) return state
      return { ...state, judging: false, record: { ...record, verdict: event.verdict, judgeError: undefined } }
    case 'judge_error':
      return { ...state, judging: false, record: { ...record, verdict: null, judgeError: event.message } }
    default:
      return state
  }
}

/** Persist unfinished work as retryable, even if the tab closes during a retry. */
export function settle(state: DebateState, message = 'Analysis interrupted. Please retry.'): DebateState {
  const errors = { ...state.record.errors }
  for (const role of ROLES) {
    if (state.statuses[role] !== 'complete' && !errors[role]) errors[role] = message
  }
  return openDebate({ ...state.record, errors })
}
