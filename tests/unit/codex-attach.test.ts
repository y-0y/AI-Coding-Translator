import { describe, expect, it, vi } from 'vitest'
import type { AppServerClient, IncomingMessage, RpcResponse } from '../../src/main/sources/codex/app-server-client'
import { CodexObserver } from '../../src/main/sources/codex/codex-observer'
import { attachableThreads, type ThreadInfo } from '../../src/main/sources/codex/thread-binding'

// Shapes taken from the real diagnosis of the user's machine (2026-11-03 21:5x):
// the old window's thread had prompts; the app had bound a new, empty thread instead.
const oldWindow: ThreadInfo = { id: '01a1a193', cwd: 'C:\\Users\\dev\\Desktop\\fix-用量', createdAt: 1793712133, updatedAt: 1793714078, ephemeral: false, parentThreadId: null, preview: "Check what's in this folder.", status: { type: 'idle' } }
const newEmptyWindow: ThreadInfo = { id: '01a1a1ad', cwd: 'C:\\Users\\dev\\Desktop\\fix-用量', createdAt: 1793714023, updatedAt: 1793714023, ephemeral: false, parentThreadId: null, preview: '', status: { type: 'idle' } }
const titleHelper: ThreadInfo = { id: 'title', cwd: oldWindow.cwd, createdAt: 1793712140, ephemeral: true }
const subAgent: ThreadInfo = { id: 'sub', cwd: oldWindow.cwd, createdAt: 1793712150, parentThreadId: '01a1a193' }

describe('attachableThreads', () => {
  it('lists user sessions most recently active first, excluding helpers, sub-agents and observed ones', () => {
    const all = [newEmptyWindow, titleHelper, subAgent, oldWindow]
    expect(attachableThreads(all, new Set()).map((t) => t.id)).toEqual(['01a1a193', '01a1a1ad'])
    expect(attachableThreads(all, new Set(['01a1a1ad'])).map((t) => t.id)).toEqual(['01a1a193'])
  })
})

describe('CodexObserver.attach', () => {
  function setup(history: unknown[]) {
    let receive!: (m: IncomingMessage) => void
    const calls: string[] = []
    const client: AppServerClient = {
      request: vi.fn(async (method): Promise<RpcResponse> => {
        calls.push(method)
        if (method === 'thread/resume') return { id: 1, result: { thread: { ...oldWindow, status: { type: 'idle' } } } }
        if (method === 'thread/turns/list') return { id: 2, result: { data: history, nextCursor: null } }
        return { id: 3, error: { message: 'unexpected' } }
      }),
      onMessage: (cb) => {
        receive = cb
      },
      onClose: vi.fn(),
      close: vi.fn()
    }
    const observer = new CodexObserver(client, {
      sessionId: 's', projectDir: oldWindow.cwd!, launchedAtSec: Number(oldWindow.createdAt),
      takenThreadIds: () => new Set(), hasSiblingSession: () => false, onUpdate: vi.fn()
    })
    return { observer, calls, send: (m: IncomingMessage) => receive(m) }
  }

  const earlierTurns = [
    {
      id: 'turn-1', status: 'completed', items: [
        { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: "Check what's in this folder." }] },
        { type: 'agentMessage', id: 'a1', text: 'This folder contains two files.' }
      ]
    },
    {
      id: 'turn-2', status: 'completed', items: [
        { type: 'userMessage', id: 'u2', content: [{ type: 'text', text: 'you use english to answer my question' }] },
        { type: 'agentMessage', id: 'a2', text: 'Sure, I will answer in English.' }
      ]
    }
  ]

  it('joins the picked thread directly (no search) and shows questions and answers sent before attaching', async () => {
    const { observer, calls } = setup(earlierTurns)
    observer.attach(oldWindow)
    await vi.waitFor(() => expect(observer.link).toBe('connected'))
    await vi.waitFor(() => expect(calls).toContain('thread/turns/list'))
    expect(calls).not.toContain('thread/loaded/list')
    expect(observer.threadId).toBe('01a1a193')
    const items = observer.mapper.snapshot()
    const prompts = items.filter((i) => i.event.kind === 'turn').map((i) => i.event.originalText)
    expect(prompts).toEqual(["Check what's in this folder.", 'you use english to answer my question'])
    expect(items.filter((i) => i.event.kind === 'final').map((i) => i.event.originalText)).toEqual(['This folder contains two files.', 'Sure, I will answer in English.'])
  })

  it('keeps receiving live events after attaching', async () => {
    const { observer, send } = setup(earlierTurns)
    observer.attach(oldWindow)
    await vi.waitFor(() => expect(observer.link).toBe('connected'))
    send({ method: 'turn/started', params: { threadId: '01a1a193', turn: { id: 'turn-3' } } })
    send({ method: 'item/completed', params: { threadId: '01a1a193', turnId: 'turn-3', item: { type: 'userMessage', id: 'u3', content: [{ type: 'text', text: 'And now?' }] } } })
    await vi.waitFor(() => expect(observer.mapper.snapshot().some((i) => i.event.originalText === 'And now?')).toBe(true))
  })
})

describe('waiting for the first prompt', () => {
  it('does not call thread/resume until the thread has a prompt (read-only polling)', async () => {
    vi.useFakeTimers()
    let preview = ''
    const calls: string[] = []
    const client: AppServerClient = {
      request: vi.fn(async (method): Promise<RpcResponse> => {
        calls.push(method)
        if (method === 'thread/read') return { id: 1, result: { thread: { ...newEmptyWindow, preview } } }
        if (method === 'thread/resume') return { id: 2, result: { thread: newEmptyWindow } }
        return { id: 3, result: { data: [], nextCursor: null } }
      }),
      onMessage: vi.fn(),
      onClose: vi.fn(),
      close: vi.fn()
    }
    const observer = new CodexObserver(client, {
      sessionId: 's', projectDir: newEmptyWindow.cwd!, launchedAtSec: 0,
      takenThreadIds: () => new Set(), hasSiblingSession: () => false, onUpdate: vi.fn()
    })
    observer.attach(newEmptyWindow)
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).not.toContain('thread/resume')
    expect(observer.link).toBe('joining')
    preview = 'first question'
    await vi.advanceTimersByTimeAsync(1500)
    expect(calls).toContain('thread/resume')
    expect(observer.link).toBe('connected')
    observer.stop()
    vi.useRealTimers()
  })

  it('sorts sessions with a prompt before empty windows even if the empty one is newer', () => {
    const newerEmpty = { ...newEmptyWindow, updatedAt: oldWindow.updatedAt as number + 1000 }
    expect(attachableThreads([newerEmpty, oldWindow], new Set()).map((t) => t.id)).toEqual(['01a1a193', '01a1a1ad'])
  })
})
