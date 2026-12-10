// Following the TUI when it switches conversations, and the observer race/robustness fixes.
// Notification sequences follow the real /resume trial (SPIKE_REPORT S3).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppServerClient, IncomingMessage, RpcResponse } from '../../src/main/sources/codex/app-server-client'
import { CodexObserver } from '../../src/main/sources/codex/codex-observer'
import { samePath, type ThreadInfo } from '../../src/main/sources/codex/thread-binding'

const DIR = 'C:\\Users\\dev\\Desktop\\fix-用量'
const EMPTY_B: ThreadInfo = { id: 'bbbbbbbb-new-empty', cwd: DIR, createdAt: 2000, preview: '', ephemeral: false, parentThreadId: null }
const OLD_A: ThreadInfo = { id: 'aaaaaaaa-old', cwd: DIR, createdAt: 1000, preview: "Check what's in this folder.", ephemeral: false, parentThreadId: null }
const TITLE: ThreadInfo = { id: 'tttttttt-title', cwd: DIR, createdAt: 2001, ephemeral: true }
const ELSEWHERE: ThreadInfo = { id: 'eeeeeeee-other', cwd: 'C:\\elsewhere', createdAt: 2002, preview: 'x' }
const turnsOf = (id: string): unknown[] =>
  id === OLD_A.id
    ? [{ id: 'turn-a', status: 'completed', items: [
        { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: "Check what's in this folder." }] },
        { type: 'agentMessage', id: 'm1', text: 'Two files.' }
      ] }]
    : []

interface Setup {
  observer: CodexObserver
  calls: Array<[string, unknown]>
  send: (m: IncomingMessage) => void
  threads: Map<string, ThreadInfo>
  resumeHook: { fn?: (id: string) => Promise<RpcResponse> }
}

function setup(opts: { sibling?: boolean; taken?: string[] } = {}): Setup {
  let receive!: (m: IncomingMessage) => void
  const calls: Array<[string, unknown]> = []
  const threads = new Map([EMPTY_B, OLD_A, TITLE, ELSEWHERE].map((t) => [t.id, { ...t }]))
  const resumeHook: Setup['resumeHook'] = {}
  const client: AppServerClient = {
    request: vi.fn(async (method, params): Promise<RpcResponse> => {
      calls.push([method, params])
      const id = (params as { threadId?: string }).threadId!
      if (method === 'thread/loaded/list') return { id: 1, result: { data: [...threads.keys()] } }
      if (method === 'thread/read') return threads.has(id) ? { id: 2, result: { thread: threads.get(id) } } : { id: 2, error: { message: 'no thread' } }
      if (method === 'thread/resume') return resumeHook.fn ? resumeHook.fn(id) : { id: 3, result: { thread: { ...threads.get(id), status: { type: 'idle' } } } }
      if (method === 'thread/turns/list') return { id: 4, result: { data: turnsOf(id), nextCursor: null } }
      return { id: 5, error: { message: 'unexpected' } }
    }),
    onMessage: (cb) => {
      receive = cb
    },
    onClose: vi.fn(),
    close: vi.fn()
  }
  const observer = new CodexObserver(client, {
    sessionId: 's', projectDir: DIR, launchedAtSec: 1999,
    takenThreadIds: () => new Set(opts.taken ?? []), hasSiblingSession: () => !!opts.sibling, onUpdate: vi.fn()
  })
  return { observer, calls, send: (m) => receive(m), threads, resumeHook }
}

const status = (threadId: string, type: string): IncomingMessage => ({ method: 'thread/status/changed', params: { threadId, status: { type, activeFlags: [] } } })
const resumes = (s: Setup, id: string): number => s.calls.filter(([m, p]) => m === 'thread/resume' && (p as { threadId: string }).threadId === id).length

afterEach(() => vi.useRealTimers())

describe('following /resume (the user report)', () => {
  it('while the launched window is still empty, follows the session the TUI resumed and loads its history', async () => {
    const s = setup()
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.threadId).toBe(EMPTY_B.id)) // bound the new, empty window
    expect(s.observer.link).toBe('joining')
    // Real sequence on /resume: notLoaded -> idle for the old thread, then active when the user types.
    s.send(status(OLD_A.id, 'notLoaded'))
    await vi.waitFor(() => expect(s.observer.threadId).toBe(OLD_A.id))
    await vi.waitFor(() => expect(s.observer.link).toBe('connected'))
    // History of the resumed conversation is shown: the user's question and Codex's answer.
    const texts = (): string[] => s.observer.mapper.snapshot().filter((i) => i.event.sessionGeneration === 1).map((i) => `${i.event.kind}:${i.event.originalText}`)
    await vi.waitFor(() => expect(texts()).toContain("turn:Check what's in this folder."))
    expect(texts()).toContain('final:Two files.')
    expect(s.observer.mapper.generation).toBe(1)
    s.observer.stop()
  })

  it('ignores helper threads, other folders and threads other sessions observe', async () => {
    const s = setup({ taken: [OLD_A.id] })
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.threadId).toBe(EMPTY_B.id))
    for (const id of [TITLE.id, ELSEWHERE.id, OLD_A.id]) s.send(status(id, 'active'))
    await new Promise((r) => setTimeout(r, 30))
    expect(s.observer.threadId).toBe(EMPTY_B.id)
    expect(s.observer.switchSuggestion).toBeUndefined()
    s.observer.stop()
  })

  it('does not switch silently when the observed conversation has content: offers a switch instead', async () => {
    const s = setup()
    s.threads.get(EMPTY_B.id)!.preview = 'my real task'
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.link).toBe('connected'))
    s.send(status(OLD_A.id, 'active'))
    await vi.waitFor(() => expect(s.observer.switchSuggestion?.threadId).toBe(OLD_A.id))
    expect(s.observer.threadId).toBe(EMPTY_B.id)
    expect(s.observer.switchSuggestion?.preview).toBe("Check what's in this folder.")
    // The user accepts.
    expect(await s.observer.switchTo(OLD_A.id)).toBe(true)
    await vi.waitFor(() => expect(s.observer.threadId).toBe(OLD_A.id))
    expect(s.observer.switchSuggestion).toBeUndefined()
    s.observer.stop()
  })

  it('with another app session on the same project, only suggests (never auto-switches)', async () => {
    const s = setup({ sibling: true })
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.threadId).toBe(EMPTY_B.id))
    s.send(status(OLD_A.id, 'active'))
    await vi.waitFor(() => expect(s.observer.switchSuggestion?.threadId).toBe(OLD_A.id))
    expect(s.observer.threadId).toBe(EMPTY_B.id)
    s.observer.stop()
  })
})

describe('/new before the first task', () => {
  it('follows a new conversation even while still waiting for the first prompt', async () => {
    const s = setup()
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.threadId).toBe(EMPTY_B.id))
    const fresh: ThreadInfo = { id: 'nnnnnnnn-new', cwd: DIR, createdAt: 2005, preview: 'after /new', ephemeral: false, parentThreadId: null }
    s.threads.set(fresh.id, fresh)
    s.send({ method: 'thread/started', params: { thread: fresh } })
    await vi.waitFor(() => expect(s.observer.threadId).toBe(fresh.id))
    s.observer.stop()
  })
})

describe('observer robustness', () => {
  it('an older join cannot flip the binding back after a switch (no concurrent joins)', async () => {
    const s = setup()
    let releaseOld!: () => void
    s.threads.get(EMPTY_B.id)!.preview = 'has prompt'
    s.resumeHook.fn = (id) =>
      id === EMPTY_B.id
        ? new Promise((r) => (releaseOld = () => r({ id: 9, result: { thread: { status: { type: 'idle' } } } })))
        : Promise.resolve({ id: 9, result: { thread: { status: { type: 'idle' } } } })
    s.observer.start()
    await vi.waitFor(() => expect(resumes(s, EMPTY_B.id)).toBe(1)) // old join stuck in thread/resume
    expect(await s.observer.switchTo(OLD_A.id)).toBe(true)
    await vi.waitFor(() => expect(s.observer.link).toBe('connected'))
    releaseOld() // the stale resume finally answers
    await new Promise((r) => setTimeout(r, 20))
    expect(s.observer.threadId).toBe(OLD_A.id)
    expect(s.calls.filter(([m, p]) => m === 'thread/turns/list' && (p as { threadId: string }).threadId === EMPTY_B.id)).toHaveLength(0)
    s.observer.stop()
  })

  it('backs off failed thread/resume attempts instead of retrying every 300 ms forever', async () => {
    vi.useFakeTimers()
    const s = setup()
    s.threads.get(EMPTY_B.id)!.preview = 'has prompt'
    s.resumeHook.fn = async () => ({ id: 9, error: { message: 'no rollout found' } })
    s.observer.start()
    await vi.advanceTimersByTimeAsync(30_000)
    // 300, 600, 1200, 2400, 4800, then every 5000 ms: about 10 attempts in 30 s, not 100.
    expect(resumes(s, EMPTY_B.id)).toBeLessThanOrEqual(12)
    expect(resumes(s, EMPTY_B.id)).toBeGreaterThanOrEqual(5)
    s.observer.stop()
  })

  it('resubscribes when the daemon unloads and reloads the observed thread', async () => {
    const s = setup()
    s.threads.get(EMPTY_B.id)!.preview = 'has prompt'
    s.observer.start()
    await vi.waitFor(() => expect(s.observer.link).toBe('connected'))
    expect(resumes(s, EMPTY_B.id)).toBe(1)
    s.send(status(EMPTY_B.id, 'notLoaded'))
    s.send(status(EMPTY_B.id, 'idle'))
    await vi.waitFor(() => expect(resumes(s, EMPTY_B.id)).toBe(2))
    expect(s.observer.threadId).toBe(EMPTY_B.id)
    expect(s.observer.mapper.generation).toBe(0) // same conversation: no new generation
    s.observer.stop()
  })

  it('stop() ends all loops', async () => {
    vi.useFakeTimers()
    const s = setup()
    s.observer.start()
    await vi.advanceTimersByTimeAsync(3000)
    s.observer.stop()
    const n = s.calls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(s.calls.length).toBe(n)
  })
})

describe('samePath', () => {
  it('compares Windows project paths case-insensitively', () => {
    expect(samePath('C:\\Users\\Dev\\Proj', 'c:/users/dev/proj/')).toBe(true)
    expect(samePath('C:\\a', 'C:\\b')).toBe(false)
  })
})
