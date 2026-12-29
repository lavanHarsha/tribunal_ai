'use client'

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  ArrowLeft, ArrowUp, Bookmark, Check, ChevronRight, Eye, EyeOff, ExternalLink, Gavel,
  History, KeyRound, ListOrdered, Menu, Moon, MoreHorizontal, PanelLeft, Plus, RefreshCw, Scale,
  Settings, ShieldCheck, Sparkles, Sun, Trash2, X, Zap,
} from 'lucide-react'

import type { DebateEvent, JudgeVerdict, Role, SavedDebate } from '@/lib/ai/types'
import { ROLES } from '@/lib/ai/types'
import { applyEvent, beginRetry, createDebate, openDebate, settle, type DebateState, type Status } from '@/lib/debate-state'
import { retryAgent, startDebate } from '@/lib/debate-client'
import { clearHistory, loadHistory, saveDebate } from '@/lib/history'
import { activeByokKey, loadByok, maskKey, saveByok, type ByokState } from '@/lib/byok'
import { loadSidebarCollapsed, loadTheme, saveSidebarCollapsed, saveTheme } from '@/lib/prefs'

type Agent = { role: Role; name: string; title: string; icon: typeof Scale; accent: string; blurb: string }
type Phase = 'triaging' | 'debate' | 'chat'
type ChatReply = { message: string; suggestions: string[] }

const agents: Agent[] = [
  { role: 'advocate', name: 'Advocate', title: 'Argues the case FOR', icon: Scale, accent: 'role-advocate', blurb: 'Building the strongest case in favour…' },
  { role: 'critic', name: 'Critic', title: 'Argues the case AGAINST', icon: Gavel, accent: 'role-critic', blurb: 'Building the strongest case against…' },
  { role: 'auditor', name: 'Auditor', title: 'Fact-checks BOTH sides', icon: ShieldCheck, accent: 'role-auditor', blurb: 'Waiting for both arguments, then it audits them…' },
]

const prompts = ['Should cities prioritize rewilding over new housing?', 'Is remote work actually better for society?', 'Do school uniforms improve student outcomes?', 'Should AI-generated art be copyrightable?']

function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `d_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000)
  if (s < 60) return 'now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

function winnerLabel(winner: JudgeVerdict['winner']): string {
  if (winner === 'advocate') return 'Advocate prevails'
  if (winner === 'critic') return 'Critic prevails'
  return 'Evenly matched'
}

function Logo() { return <div className="brand-mark" aria-label="Tribunal home"><span>TR</span></div> }

function parseInlineBold(str: string) {
  const parts = str.split(/(\*\*.*?\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    return part
  })
}

function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      {text.split('\n').map((line, i) => {
        if (line.startsWith('## ')) return <h3 key={i}>{parseInlineBold(line.slice(3))}</h3>
        if (line.startsWith('### ')) return <h4 key={i}>{parseInlineBold(line.slice(4))}</h4>
        if (line.startsWith('> ')) return <blockquote key={i}>{parseInlineBold(line.slice(2))}</blockquote>
        if (line.startsWith('- ')) return <li key={i}>{parseInlineBold(line.slice(2))}</li>
        return line ? <p key={i}>{parseInlineBold(line)}</p> : <div key={i} className="line-gap" />
      })}
    </div>
  )
}

function Sidebar({ open, onClose, dark, setDark, onNew, history, onSelect, onClear, onOpenSettings, byokOn }: {
  open: boolean; onClose: () => void; dark: boolean; setDark: (v: boolean) => void; onNew: () => void
  history: SavedDebate[]; onSelect: (d: SavedDebate) => void; onClear: () => void; onOpenSettings: () => void; byokOn: boolean
}) {
  return <>
    <AnimatePresence>
      {open && (
        <motion.button
          className="drawer-scrim"
          aria-label="Close menu"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        />
      )}
    </AnimatePresence>
    <aside className={`sidebar ${open ? 'sidebar-open' : ''}`} aria-label="Main navigation">
      <div className="sidebar-top"><div className="brand"><Logo /><span>TRIBUNAL</span></div><button className="icon-button mobile-only" onClick={onClose} aria-label="Close menu"><X size={18} /></button></div>
      <button className="new-debate" onClick={onNew} aria-label="Start a new debate"><Sparkles size={15} className="new-debate-icon" /> <span>New debate</span></button>
      <nav className="nav-list"><a className="nav-active" href="#workspace" onClick={onClose}><PanelLeft size={16} /> Workspace</a><a href="#history" onClick={onClose}><History size={16} /> Recent debates <b>{history.length}</b></a><a href="#saved" onClick={onClose}><Bookmark size={16} /> Saved debates</a></nav>
      <div className="sidebar-section" id="history">
        <p>RECENT{history.length > 0 && <button className="clear-history" onClick={onClear}>Clear</button>}</p>
        {history.length === 0 ? <span className="history-empty">No debates yet</span> : history.map(item => (
          <button className="history-item" key={item.id} onClick={() => onSelect(item)} title={item.proposition}><span className="history-dot" />{item.proposition}<small>{timeAgo(item.createdAt)}</small></button>
        ))}
      </div>
      <div className="sidebar-bottom">
        <button className="sidebar-action" onClick={() => { onClose(); onOpenSettings() }}>
          <Settings size={16} />
          <span>Settings</span>
          {byokOn && <span className="byok-sidebar-tag">BYOK</span>}
        </button>
        <button className="sidebar-action" onClick={() => setDark(!dark)}>
          {dark ? <Sun size={16} /> : <Moon size={16} />}
          <span>{dark ? 'Light mode' : 'Dark mode'}</span>
        </button>
        <div className="account-divider" />
        <div className="account" tabIndex={0} role="button" aria-label="Account details">
          <div className="avatar">DA</div>
          <div className="account-info">
            <strong>Demo Account</strong>
            <small>Personal workspace</small>
          </div>
          <MoreHorizontal size={16} />
        </div>
      </div>
    </aside>
  </>
}

function StatusPill({ status }: { status: Status }) { const label = status === 'idle' ? 'READY' : status === 'analyzing' ? 'ANALYZING' : status === 'generating' ? 'GENERATING' : status === 'complete' ? 'COMPLETE' : 'ERROR'; return <span className={`status status-${status}`}><i />{label}</span> }

function AgentBody({ agent, status, content, errorMessage, disabled, onRetry }: {
  agent: Agent; status: Status; content: string; errorMessage?: string; disabled: boolean; onRetry: () => void
}) {
  if (status === 'analyzing') return <div className="analyzing"><span /><span /><span /><p>{agent.blurb}</p></div>
  return <>
    {status === 'error' && (
      <div className="error-state">
        <p role="status">{content && 'Incomplete response. '}{errorMessage || 'Analysis interrupted.'}</p>
        <button className="retry" disabled={disabled} aria-label={`Retry ${agent.name} analysis`}
          onClick={e => { e.stopPropagation(); onRetry() }}>
          <RefreshCw size={14} /> Retry analysis
        </button>
      </div>
    )}
    {content && <Markdown text={content} />}
  </>
}

function AgentCard({ onFocus, ...body }: Parameters<typeof AgentBody>[0] & { onFocus: () => void }) {
  const { agent, status } = body
  const Icon = agent.icon
  return <motion.article className={`agent-card ${agent.accent} ${status === 'error' ? 'has-error' : ''}`} tabIndex={0} onClick={onFocus}
    onKeyDown={e => {
      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault()
        onFocus()
      }
    }}>
    <div className="agent-head"><div className="agent-identity"><div className="role-icon"><Icon size={18} /></div><div><h3>{agent.name}</h3><p>{agent.title}</p></div></div><StatusPill status={status} /></div>
    <div className="card-body"><AgentBody {...body} /></div>
    {status === 'generating' && <span className="cursor" aria-label="Generating" />}
    <div className="card-foot"><span>{status === 'complete' ? 'Analysis complete' : status === 'error' ? 'Analysis incomplete' : status === 'idle' ? 'Click to focus' : 'Generating…'}</span><ChevronRight size={15} /></div>
  </motion.article>
}

function SettingsModal({ open, onClose, dark, setDark, byok, setByok }: {
  open: boolean; onClose: () => void; dark: boolean; setDark: (v: boolean) => void
  byok: ByokState; setByok: (b: ByokState) => void
}) {
  const [draft, setDraft] = useState(byok.key)
  const [show, setShow] = useState(false)

  useEffect(() => { if (open) { setDraft(byok.key); setShow(false) } }, [open, byok.key])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="modal-scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div className="modal" role="dialog" aria-modal="true" aria-label="Settings" onClick={e => e.stopPropagation()}
            initial={{ opacity: 0, y: 12, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .98 }} transition={{ duration: .18 }}>
            <div className="modal-head"><h2>Settings</h2><button className="icon-button" onClick={onClose} aria-label="Close settings"><X size={18} /></button></div>
            <div className="modal-body">
              <div className="setting-group">
                <div className="group-label"><Sun size={13} /> Appearance</div>
                <div className="segmented">
                  <button className={!dark ? 'active' : ''} onClick={() => setDark(false)}><Sun size={15} /> Light</button>
                  <button className={dark ? 'active' : ''} onClick={() => setDark(true)}><Moon size={15} /> Dark</button>
                </div>
              </div>

              <div className="setting-group">
                <div className="group-label"><KeyRound size={13} /> Your own API key (BYOK)</div>
                <div className="setting-row">
                  <div className="txt"><strong>Run debates on my key</strong><small>Uses your Google billing instead of the shared key. Great if you want unlimited, private usage.</small></div>
                  <button className="switch" role="switch" aria-checked={byok.enabled} aria-label="Use my own API key"
                    onClick={() => setByok(saveByok({ enabled: !byok.enabled, key: draft.trim() }))} />
                </div>
                <div className="byok-field">
                  <div className="byok-input-row">
                    <input type={show ? 'text' : 'password'} value={draft} onChange={e => setDraft(e.target.value)}
                      placeholder="Paste your Gemini API key" spellCheck={false} autoComplete="off" aria-label="Gemini API key" />
                    <button className="ghost-btn" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide key' : 'Show key'}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </div>
                  <div className="btn-row">
                    <button className="btn" onClick={() => setByok(saveByok({ enabled: byok.enabled, key: draft.trim() }))} disabled={!draft.trim()}><Check size={14} /> Save key</button>
                    <button className="btn secondary" onClick={() => { setDraft(''); setByok(saveByok({ enabled: false, key: '' })) }} disabled={!byok.key}><Trash2 size={14} /> Remove</button>
                    <a className="btn secondary" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer"><ExternalLink size={14} /> Get a free key</a>
                  </div>
                  {byok.enabled && byok.key.trim() && <span className="byok-status"><Check size={12} /> Active — using {maskKey(byok.key)}</span>}
                  <p className="byok-help">Your key is stored only in this browser and passed straight to Google for your requests — it is never logged or kept on our servers. Create one free at <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">Google&nbsp;AI&nbsp;Studio</a>.</p>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default function Page() {
  const reduce = useReducedMotion()
  const [dark, setDark] = useState(true)
  const [drawer, setDrawer] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [byok, setByok] = useState<ByokState>({ enabled: false, key: '' })
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [phase, setPhase] = useState<Phase>('triaging')
  const [chat, setChat] = useState<ChatReply | null>(null)
  const [focused, setFocused] = useState<Role | null>(null)
  const [active, setActive] = useState<Role>('advocate')
  const [debate, setDebate] = useState(() => createDebate('', ''))
  const { record, statuses, judging } = debate
  const { contents, errors: agentErrors, verdict, judgeError, refined: refinedProp } = record
  const [globalError, setGlobalError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [history, setHistory] = useState<SavedDebate[]>([])
  const [promptIndex, setPromptIndex] = useState(0)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  // The key we actually send: only when BYOK is on and a key exists.
  const byokKey = activeByokKey(byok)

  useEffect(() => { document.documentElement.classList.toggle('dark', dark); document.documentElement.classList.toggle('light', !dark) }, [dark])
  useEffect(() => { const timer = setInterval(() => setPromptIndex(i => (i + 1) % prompts.length), 5000); return () => clearInterval(timer) }, [])
  useEffect(() => {
    setHistory(loadHistory())
    const storedTheme = loadTheme(); if (storedTheme !== null) setDark(storedTheme)
    setCollapsed(loadSidebarCollapsed())
    setByok(loadByok())
  }, [])
  useEffect(() => () => { abortRef.current?.abort() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); newDebate() }
      if (e.key === 'Escape') {
        if (drawer) setDrawer(false)
        else if (focused) setFocused(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer, focused])

  const applyTheme = (v: boolean) => { setDark(v); saveTheme(v) }
  const toggleSidebar = () => setCollapsed(c => { const n = !c; saveSidebarCollapsed(n); return n })

  const canRetry = (role: Role) => !running && (role !== 'auditor' ||
    (statuses.advocate === 'complete' && statuses.critic === 'complete'))

  const run = async (initial: DebateState, role?: Role) => {
    if (role && (abortRef.current || !canRetry(role))) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    let current = initial
    let inDebate = !!role
    let replied = false
    let error: string | undefined
    setRunning(true)
    setGlobalError(null)
    setDebate(current)
    if (role) {
      // Invalidate storage before awaiting the network, including failed or abandoned retries.
      setHistory(saveDebate(settle(current).record))
    } else {
      setQuery(initial.record.proposition)
      setSubmitted(true)
      setFocused(null)
      setChat(null)
      setPhase('triaging')
    }

    const handleEvent = (event: DebateEvent) => {
      if (abortRef.current !== controller || controller.signal.aborted) return
      if (event.type === 'error') throw new Error(event.message)
      if (event.type === 'proposition_ready') {
        inDebate = true
        setPhase('debate')
      } else if (event.type === 'chat_reply') {
        replied = true
        setChat({ message: event.message, suggestions: event.suggestions ?? [] })
        setPhase('chat')
      }
      current = applyEvent(current, event)
      setDebate(current)
    }

    try {
      const { proposition, refined, contents } = initial.record
      if (role) {
        const context = role === 'auditor' ? { advocate: contents.advocate, critic: contents.critic } : undefined
        await retryAgent(refined || proposition, role, handleEvent, controller.signal, byokKey, context)
      } else {
        await startDebate(proposition, handleEvent, controller.signal, byokKey)
        if (!inDebate && !replied) throw new Error('The debate ended before intake finished. Please retry.')
      }
    } catch (err) {
      if (abortRef.current !== controller) return
      error = controller.signal.aborted ? 'Request cancelled.' :
        err instanceof Error ? err.message : 'The debate was interrupted.'
      if (!inDebate) {
        setPhase('chat')
        setChat({ message: error, suggestions: prompts.slice(0, 3) })
      } else {
        setGlobalError(error)
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setRunning(false)
        if (inDebate) {
          const final = settle(current, error)
          setDebate(final)
          setHistory(saveDebate(final.record))
        }
      }
    }
  }

  const retry = (role: Role) => run(beginRetry(debate, role), role)

  const startFromText = (text: string) => {
    if (text.trim()) void run(createDebate(makeId(), text.trim()))
  }

  const submit = () => startFromText(query.trim() || prompts[promptIndex])

  const newDebate = () => {
    abortRef.current?.abort(); abortRef.current = null
    setRunning(false); setSubmitted(false); setFocused(null); setQuery(''); setGlobalError(null)
    setDebate(createDebate('', '')); setChat(null); setPhase('triaging')
    setDrawer(false)
    setTimeout(() => { inputRef.current?.focus() }, 60)
  }

  const openSaved = (record: SavedDebate) => {
    abortRef.current?.abort(); abortRef.current = null
    setRunning(false); setSubmitted(true); setFocused(null); setGlobalError(null)
    setChat(null); setPhase('debate')
    setQuery(record.proposition)
    setDebate(openDebate(record))
    setDrawer(false)
  }

  const agentsDone = submitted && phase === 'debate' && ROLES.every(r => statuses[r] === 'complete' || statuses[r] === 'error')
  const showVerdict = agentsDone && (judging || !running || !!verdict)
  const focusedAgent = agents.find(a => a.role === (focused ?? active))!
  const FocusIcon = focusedAgent.icon
  const keyPoints = verdict?.keyPoints ?? []
  const summary = verdict?.summary ?? ''

  return <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''} ${!submitted ? 'is-home' : ''}`}>
    <Sidebar open={drawer} onClose={() => setDrawer(false)} dark={dark} setDark={applyTheme} onNew={newDebate} history={history} onSelect={openSaved} onClear={() => setHistory(clearHistory())} onOpenSettings={() => setSettingsOpen(true)} byokOn={!!byokKey} />
    <main className="main-content" id="workspace">
      <header className="topbar">
        <div className="topbar-left">
          <button className="icon-button mobile-only" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu size={20} /></button>
          <button className="icon-button desktop-only sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'} title={collapsed ? 'Show sidebar' : 'Hide sidebar'}><PanelLeft size={19} /></button>
          <div className="topbar-title">{submitted ? <><span className="eyebrow">{phase === 'chat' ? 'TRIBUNAL' : running ? 'DEBATE / LIVE' : 'DEBATE'}</span><strong>{query || prompts[promptIndex]}</strong></> : <span className="eyebrow">A CLEARER WAY TO THINK</span>}</div>
        </div>
        <div className="topbar-actions">
          {running && <button className="icon-button" aria-label="Cancel request" title="Cancel request"
            onClick={() => abortRef.current?.abort()}><X size={17} /></button>}
          {byokKey && <span className="byok-badge desktop-only"><KeyRound size={12} /> BYOK</span>}
          <button className="icon-button" onClick={() => applyTheme(!dark)} aria-label="Toggle theme">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          <button className="icon-button" onClick={() => setSettingsOpen(true)} aria-label="Settings"><Settings size={17} /></button>
        </div>
      </header>

      <AnimatePresence mode="wait">
        {!submitted ? (
          <motion.section className="home-view" key="home" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: reduce ? 0 : .35 }}>
            <div className="home-intro"><div className="intro-kicker"><span /> THREE MINDS. ONE QUESTION.</div><h1>Think it<br /><em>through.</em></h1><p>Bring a complex question to the table. An Advocate argues for it, a Critic argues against, an Auditor checks both — then the Judge delivers a verdict.</p></div>
            <div className="composer-wrap">
              <textarea ref={inputRef} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); submit() } }} placeholder="What would you like to debate?" aria-label="Debate question" rows={2} />
              <button className="submit-button" onClick={submit} aria-label="Start debate"><ArrowUp size={18} /></button>
              <div className="composer-meta"><span><Zap size={13} /> Three independent perspectives</span><kbd>Enter ↵</kbd></div>
            </div>
            <div className="suggestions"><span>TRY ONE OF THESE</span>{prompts.map((p, i) => <button key={p} className={i === promptIndex ? 'suggestion-current' : ''} onClick={() => setQuery(p)}>{p}<ArrowUp size={13} /></button>)}</div>
          </motion.section>
        ) : phase === 'triaging' ? (
          <motion.section className="intake" key="intake" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="intro-kicker"><span /> READING YOUR QUESTION</div>
            <h1 className="question">{query}</h1>
            <div className="reading"><span className="spinner" /> Deciding how to convene the tribunal…</div>
          </motion.section>
        ) : phase === 'chat' ? (
          <motion.section className="chat-view" key="chat" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <div className="debate-summary"><div><span className="eyebrow">YOU SAID</span><h1>{query}</h1></div><button className="text-button" onClick={newDebate}><ArrowLeft size={15} /> New debate</button></div>
            <div className="chat-bubble">
              <div className="who"><Sparkles size={14} /> TRIBUNAL</div>
              <p className="msg">{chat?.message || 'Bring me a debatable question and I will convene the tribunal.'}</p>
            </div>
            {(chat?.suggestions?.length ?? 0) > 0 && (
              <div className="chat-suggestions"><span>OR PUT ONE OF THESE ON TRIAL</span>
                {chat!.suggestions.map(s => <button key={s} onClick={() => startFromText(s)}>{s}<ArrowUp size={14} /></button>)}
              </div>
            )}
            <div className="debate-footer">
              <div className="debate-footer-card">
                <div className="debate-footer-text">
                  <span className="debate-footer-eyebrow"><Sparkles size={12} /> NEXT STEP</span>
                  <h3 className="debate-footer-title">Start a new debate</h3>
                  <p className="debate-footer-desc">Bring a complex question to put on trial with three AI perspectives and a judge.</p>
                </div>
                <button className="new-debate-btn" onClick={newDebate} aria-label="Start a new debate">
                  <Sparkles size={15} />
                  <span>Start new debate</span>
                </button>
              </div>
            </div>
          </motion.section>
        ) : (
          <motion.section className="debate-view" key="debate" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="debate-summary">
              <div>
                <span className="eyebrow">THE QUESTION</span>
                <h1>{query || prompts[promptIndex]}</h1>
                {refinedProp && refinedProp.trim().toLowerCase() !== query.trim().toLowerCase() && (
                  <p className="reframed"><span>Framed for the tribunal</span>{refinedProp}</p>
                )}
              </div>
              <button className="text-button" onClick={newDebate}><ArrowLeft size={15} /> New debate</button>
            </div>
            <div className="timeline">
              <div className="timeline-line" />
              <div className="timeline-step done"><Check size={13} /><span>Question</span></div>
              <div className={`timeline-step ${agentsDone ? 'done' : ''}`}><span>{agentsDone ? <Check size={13} /> : '01'}</span><span>Perspectives</span></div>
              <div className={`timeline-step ${verdict ? 'done' : ''}`}><span>{verdict ? <Check size={13} /> : '02'}</span><span>Verdict</span></div>
            </div>
            {globalError && <div className="error-banner" role="alert"><span>{globalError}</span><button onClick={() => setGlobalError(null)} aria-label="Dismiss error"><X size={14} /></button></div>}
            <div className="agents-grid">
              {agents.map(agent => (
                <AgentCard key={agent.role} agent={agent} status={statuses[agent.role]} disabled={!canRetry(agent.role)} content={contents[agent.role]} errorMessage={agentErrors[agent.role]} onFocus={() => { setFocused(agent.role); setActive(agent.role) }} onRetry={() => { void retry(agent.role) }} />
              ))}
            </div>
            <AnimatePresence>
              {showVerdict && (
                <motion.section className="verdict" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <div className="verdict-label"><Gavel size={15} /> THE JUDGE&apos;S VERDICT{verdict && <span className={`winner-tag winner-${verdict.winner}`}>{winnerLabel(verdict.winner)}</span>}</div>
                  {judging && !verdict ? (
                    <div className="verdict-pending"><div className="analyzing"><span /><span /><span /><p>The Judge is weighing all three arguments…</p></div></div>
                  ) : verdict ? (
                    <>
                      <div className="verdict-grid">
                        <div><h2>{verdict.verdict}</h2><p className="verdict-summary">{summary || 'The Judge did not leave a summary, but the key points below still stand.'}</p></div>
                        <div className="verdict-facts">
                          <div><span>KEY DISAGREEMENT</span><strong>{verdict.keyDisagreement || '—'}</strong></div>
                          <div><span>FACTUAL CONCERN</span><strong>{verdict.factualConcerns[0] || 'None flagged'}</strong></div>
                          <div>
                            <span>JUDGE’S CONFIDENCE ESTIMATE</span>
                            <strong>{verdict.confidence === null ? 'Unavailable' : <>
                              {Math.round(verdict.confidence)}%
                              <i className="confidence-bar" style={{ width: `${verdict.confidence}%` }} />
                            </>}</strong>
                          </div>
                        </div>
                      </div>
                      {keyPoints.length > 0 && (
                        <div className="judge-points">
                          <div className="jp-head"><ListOrdered size={14} /> THE JUDGE&apos;S POINTS</div>
                          <ol>{keyPoints.map((p, i) => <li key={i}>{p}</li>)}</ol>
                        </div>
                      )}
                      {(verdict.strongestArgument || verdict.weakestArgument || verdict.factualConcerns.length > 1) && (
                        <div className="verdict-details">
                          {verdict.strongestArgument && <div><span>STRONGEST ARGUMENT</span><p>{verdict.strongestArgument}</p></div>}
                          {verdict.weakestArgument && <div><span>WEAKEST ARGUMENT</span><p>{verdict.weakestArgument}</p></div>}
                          {verdict.factualConcerns.length > 1 && <div><span>OTHER FACTUAL CONCERNS</span><ul>{verdict.factualConcerns.slice(1).map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="verdict-error" role="status">
                      <p>{judgeError || 'Verdict unavailable for this debate.'}</p>
                      <small>A full rerun generates new arguments, an audit and a verdict.</small>
                      <button className="retry" disabled={running}
                        onClick={() => { void run(createDebate(record.id, record.proposition)) }}>
                        <RefreshCw size={14} /> Rerun full debate
                      </button>
                    </div>
                  )}
                </motion.section>
              )}
            </AnimatePresence>
            <div className="debate-footer">
              <div className="debate-footer-card">
                <div className="debate-footer-text">
                  <span className="debate-footer-eyebrow"><Sparkles size={12} /> {running ? 'IN PROGRESS' : verdict ? 'CASE CONCLUDED' : 'NEXT STEP'}</span>
                  <h3 className="debate-footer-title">Ready for another case?</h3>
                  <p className="debate-footer-desc">Test another premise, dilemma, or policy decision with three independent AI perspectives.</p>
                </div>
                <button className="new-debate-btn" onClick={newDebate} aria-label="Start a new debate">
                  <Sparkles size={15} />
                  <span>Start new debate</span>
                </button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </main>

    <AnimatePresence>
      {focused && phase === 'debate' && (
        <motion.div className="focus-layer" onClick={() => setFocused(null)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <motion.section className={`focus-card ${focusedAgent.accent}`} onClick={e => e.stopPropagation()} initial={{ opacity: 0, scale: 0.95, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 10 }} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}>
            <div className="focus-head"><button className="icon-button" onClick={() => setFocused(null)} aria-label="Close focus mode"><X size={19} /></button><div className="focused-title"><FocusIcon size={19} /><div><span className="eyebrow">FOCUSED PERSPECTIVE</span><h2>{focusedAgent.name}</h2></div></div><StatusPill status={statuses[focused]} /></div>
            <div className="focus-switcher">{agents.map(a => <button className={a.role === focused ? 'active' : ''} key={a.role} onClick={() => { setFocused(a.role); setActive(a.role) }}>{a.name}</button>)}</div>
            <div className="focus-content">
              <AgentBody agent={focusedAgent} status={statuses[focused]} content={contents[focused]}
                errorMessage={agentErrors[focused]} disabled={!canRetry(focused)} onRetry={() => { void retry(focused) }} />
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>

    <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} dark={dark} setDark={applyTheme} byok={byok} setByok={setByok} />
  </div>
}
