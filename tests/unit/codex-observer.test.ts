import { describe, expect, it, vi } from 'vitest'
import type { AppServerClient, IncomingMessage, RpcResponse } from '../../src/main/sources/codex/app-server-client'
import { CodexObserver } from '../../src/main/sources/codex/codex-observer'

// preview = first prompt: the observer only joins once the thread has one.
const thread = { id: 'thread-1', cwd: 'C:\\project', createdAt: 1000, preview: 'What do you think of this current design?' }
const historyTurn = {
  id: 'turn-1', status: 'completed', items: [
    { type: 'userMessage', id: 'prompt-1', content: [{ type: 'text', text: 'What do you think of this current design?' }] },
    { type: 'reasoning', id: 'hidden-1', text: 'Hidden reasoning must not be displayed.' },
    { type: 'agentMessage', id: 'answer-1', text: 'The design is sound.' }
  ]
}

function setup(history = [historyTurn]) {
  let receive!: (message: IncomingMessage) => void
  let finishResume!: (response: RpcResponse) => void
  const updates = vi.fn()
  const client: AppServerClient = {
    request: vi.fn(async (method) => {
      if (method === 'thread/loaded/list') return { id: 1, result: { data: [thread.id] } }
      if (method === 'thread/read') return { id: 2, result: { thread } }
      if (method === 'thread/turns/list') return { id: 4, result: { data: history, nextCursor: null } }
      return new Promise<RpcResponse>((resolve) => { finishResume = resolve })
    }),
    onMessage: (cb) => { receive = cb },
    onClose: vi.fn(),
    close: vi.fn()
  }
  const observer = new CodexObserver(client, {
    sessionId: 'session-1', projectDir: thread.cwd, launchedAtSec: 999,
    takenThreadIds: () => new Set(), hasSiblingSession: () => false, onUpdate: updates
  })
  return { observer, client, updates, send: (m: IncomingMessage) => receive(m), finish: () => finishResume({ id: 3, result: { thread: { ...thread, status: { type: 'idle' } } } }) }
}

describe('CodexObserver subscription', () => {
  it('keeps a text-only answer received before the resume response', async () => {
    const { observer, send, finish } = setup()
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    send({ method: 'turn/started', params: { threadId: thread.id, turn: { id: 'turn-1' } } })
    send({ method: 'item/completed', params: { threadId: thread.id, turnId: 'turn-1', item: { type: 'agentMessage', id: 'answer-1', text: 'The design is sound.' } } })
    send({ method: 'turn/completed', params: { threadId: thread.id, turn: { id: 'turn-1', status: 'completed' } } })
    finish()
    await vi.waitFor(() => expect(observer.link).toBe('connected'))
    observer.stop()
    const answers = observer.mapper.snapshot().filter((i) => i.event.kind === 'final')
    expect(answers).toHaveLength(1)
    expect(answers[0].event.originalText).toBe('The design is sound.')
    expect(observer.mapper.activity).toBe('idle')
  })

  it('publishes activity changes even when no timeline card changes', async () => {
    const { observer, updates, send, finish } = setup([])
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    finish()
    await vi.waitFor(() => expect(observer.link).toBe('connected'))
    const before = updates.mock.calls.length
    send({ method: 'thread/status/changed', params: { threadId: thread.id, status: { type: 'active', activeFlags: [] } } })
    observer.stop()
    expect(observer.mapper.activity).toBe('working')
    expect(updates.mock.calls.length).toBe(before + 1)
  })

  it('recovers a short answer completed before subscription without showing reasoning', async () => {
    const { observer, finish } = setup()
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    finish()
    await vi.waitFor(() => expect(observer.mapper.snapshot().some((i) => i.event.kind === 'final')).toBe(true))
    observer.stop()
    expect(observer.mapper.snapshot().map((i) => i.event.originalText)).toContain('The design is sound.')
    expect(observer.mapper.snapshot().some((i) => i.event.originalText.includes('Hidden reasoning'))).toBe(false)
    expect(observer.mapper.activity).toBe('idle')
  })

  it('loads every history page for the bound thread', async () => {
    const { observer, client, finish } = setup()
    const request = vi.mocked(client.request)
    const original = request.getMockImplementation()!
    request.mockImplementation(async (method, params) => {
      if (method !== 'thread/turns/list') return original(method, params)
      const p = params as { threadId: string; cursor?: string }
      expect(p.threadId).toBe(thread.id)
      return { id: 4, result: p.cursor ? { data: [historyTurn], nextCursor: null } : { data: [], nextCursor: 'next-page' } }
    })
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    finish()
    await vi.waitFor(() => expect(observer.mapper.snapshot().some((i) => i.event.kind === 'final')).toBe(true))
    observer.stop()
    expect(request.mock.calls.filter(([method]) => method === 'thread/turns/list')).toHaveLength(2)
  })

  it('preserves live activity and text when an older history snapshot arrives', async () => {
    const { observer, send, finish } = setup()
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    send({ method: 'turn/started', params: { threadId: thread.id, turn: { id: 'turn-1' } } })
    send({ method: 'item/agentMessage/delta', params: { threadId: thread.id, turnId: 'turn-1', itemId: 'answer-1', delta: 'Newer live answer' } })
    finish()
    await vi.waitFor(() => expect(observer.mapper.snapshot().some((i) => i.event.originalText.includes('What do you think'))).toBe(true))
    observer.stop()
    const answer = observer.mapper.snapshot().find((i) => i.event.upstreamId === 'answer-1')!
    expect(answer.event.originalText).toBe('Newer live answer')
    expect(answer.event.finalized).toBe(false)
    expect(observer.mapper.activity).toBe('working')
  })

  it('reports a history read failure while keeping live observation connected', async () => {
    const { observer, client, send, finish } = setup([])
    const request = vi.mocked(client.request)
    const original = request.getMockImplementation()!
    request.mockImplementation((method, params) => method === 'thread/turns/list'
      ? Promise.resolve({ id: 4, error: { message: 'history unavailable' } })
      : original(method, params))
    observer.start()
    await vi.waitFor(() => expect(observer.link).toBe('joining'))
    finish()
    await vi.waitFor(() => expect(observer.historyError).toContain('history unavailable'))
    send({ method: 'item/completed', params: { threadId: thread.id, turnId: 'turn-2', item: { type: 'agentMessage', id: 'answer-2', text: 'Live still works.' } } })
    observer.stop()
    expect(observer.link).toBe('connected')
    expect(observer.mapper.snapshot().some((i) => i.event.originalText === 'Live still works.')).toBe(true)
  })
})
