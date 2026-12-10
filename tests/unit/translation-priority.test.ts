// Repro (2026-11-04): after connecting a long session (e.g. log mode on a 500-card Claude session),
// every history message was queued oldest-first; a new question ("hello") in another tab stayed at
// "翻译中…" until the whole backlog was done, and the backlog beyond the queue limit failed.
import { describe, expect, it } from 'vitest'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import { Translator } from '../../src/main/translation/translator'
import type { OperationEvent, TimelineItem } from '../../src/shared/types'

function item(sessionId: string, id: string, text: string, patch: Partial<OperationEvent> = {}): TimelineItem {
  return {
    event: {
      id: `${sessionId}:${id}`, sessionId, sessionGeneration: 0, agent: 'claude', source: 'claude-transcript', evidence: 'structured',
      sequence: 0, revision: 0, observedAt: 0, kind: 'final', executionState: 'completed', originalText: text, finalized: true, ...patch
    },
    translation: { status: 'skipped' }
  }
}

describe('translation scheduling with a large history backlog', () => {
  it.each([80, 150])('with %i queued history messages, a new question and its answer are translated next', async (backlog) => {
    const done: string[] = []
    const c = new TranslationCoordinator((_s, id) => done.push(id))
    const slow = async (t: string): Promise<string> => {
      await new Promise((r) => setTimeout(r, 50))
      return `【译】${t}`
    }
    c.configure(new Translator(slow, 'ns', { sleep: async () => {} }))
    // History of a long session.
    c.decorate(Array.from({ length: backlog }, (_, i) => item('big', `m${i}`, `History message number ${i}.`)))
    // The user asks in another tab.
    const fresh = [item('small', 't1', 'hello', { kind: 'turn', upstreamId: 'turn-1' }), item('small', 'a1', 'Hello! How can I help you today?')]
    c.decorate(fresh)
    await new Promise((r) => setTimeout(r, 400))
    const [q, a] = c.decorate(fresh)
    expect(q.translation).toMatchObject({ status: 'success', segments: [{ v: '【译】hello' }] })
    expect(a.translation).toMatchObject({ status: 'success' })
    const history = (i: number) => c.decorate([item('big', `m${i}`, `History message number ${i}.`)])[0].translation
    // The newest history came first; on overflow only the oldest waiting history was given up (retryable).
    expect(history(backlog - 1).status).toBe('success')
    if (backlog > 100) expect(history(10)).toMatchObject({ status: 'failed', reason: expect.stringContaining('较早的内容') })
  })
})
