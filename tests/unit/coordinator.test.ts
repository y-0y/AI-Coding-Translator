import { describe, expect, it } from 'vitest'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import { Translator } from '../../src/main/translation/translator'
import type { OperationEvent, TimelineItem } from '../../src/shared/types'

function item(id: string, text: string, patch: Partial<OperationEvent> = {}): TimelineItem {
  return {
    event: {
      id, sessionId: 's', sessionGeneration: 0, agent: 'codex', source: 'codex-app-server', evidence: 'structured',
      sequence: 0, revision: 0, observedAt: 0, kind: 'final', executionState: 'completed', originalText: text, finalized: true, ...patch
    },
    translation: { status: 'skipped' }
  }
}

function setup(fn = async (t: string): Promise<string> => `【译】${t}`): { c: TranslationCoordinator; done: string[]; flush: () => Promise<void> } {
  const done: string[] = []
  const c = new TranslationCoordinator((_s, id) => done.push(id))
  c.configure(new Translator(fn, 'ns', { sleep: async () => {} }))
  return { c, done, flush: () => new Promise((r) => setTimeout(r, 20)) }
}

describe('TranslationCoordinator', () => {
  it('translates finished English messages and overlays the result', async () => {
    const { c, done, flush } = setup()
    const [first] = c.decorate([item('e1', 'I only inspected the files.')])
    expect(first.translation.status).toBe('translating')
    await flush()
    expect(done).toEqual(['e1'])
    const [second] = c.decorate([item('e1', 'I only inspected the files.', { kind: 'final', revision: 3 })])
    expect(second.translation).toMatchObject({ status: 'success', tier: 'T2' })
    expect(second.translation.segments?.[0].v).toBe('【译】I only inspected the files.')
  })

  it('never shows an old translation for changed text (I5)', async () => {
    const { c, flush } = setup()
    c.decorate([item('e1', 'Old text here.')])
    await flush()
    const [changed] = c.decorate([item('e1', 'New text here.')])
    expect(changed.translation.status).toBe('translating')
  })

  it('waits for streaming messages to finish and skips Chinese ones', () => {
    const { c } = setup()
    expect(c.decorate([item('a', 'Partial answ', { finalized: false })])[0].translation.status).toBe('queued')
    expect(c.decorate([item('b', '没有 README，我只读取了文件。')])[0].translation.status).toBe('not-needed')
  })

  it('leaves tool, command and approval cards (T0) untouched', () => {
    const { c } = setup()
    const t0 = { ...item('x', 'Set-Content x', { kind: 'command' }), translation: { tier: 'T0' as const, status: 'success' as const, segments: [] } }
    expect(c.decorate([t0])[0]).toBe(t0)
  })

  it('shows why nothing is translated when not configured', () => {
    const c = new TranslationCoordinator(() => {})
    c.configure(undefined, '未启用翻译')
    expect(c.decorate([item('e', 'Hello world.')])[0].translation).toEqual({ status: 'skipped', reason: '未启用翻译' })
  })

  it('discards results that arrive after the settings changed', async () => {
    const { c, done, flush } = setup(async (t) => {
      await new Promise((r) => setTimeout(r, 10))
      return `【译】${t}`
    })
    c.decorate([item('e1', 'Some text.')])
    c.configure(undefined, '未启用翻译')
    await flush()
    expect(done).toEqual([])
    expect(c.decorate([item('e1', 'Some text.')])[0].translation.status).toBe('skipped')
  })

  it('request() lets a failed translation run again', async () => {
    let fail = true
    const { c, flush } = setup(async (t) => {
      if (fail) throw new Error('down')
      return `【译】${t}`
    })
    c.decorate([item('e1', 'Retry this.')])
    await flush()
    expect(c.decorate([item('e1', 'Retry this.')])[0].translation.status).toBe('failed')
    fail = false
    c.request('e1')
    c.decorate([item('e1', 'Retry this.')])
    await flush()
    expect(c.decorate([item('e1', 'Retry this.')])[0].translation.status).toBe('success')
  })
})

describe('TranslationCoordinator — closing a session', () => {
  it('forgetSession drops that session only, and a result arriving after closing is discarded', async () => {
    let release!: () => void
    const done: string[] = []
    const c = new TranslationCoordinator((_s, id) => done.push(id))
    c.configure(new Translator(async (t) => {
      if (t.includes('Slow')) await new Promise<void>((r) => (release = r))
      return `【译】${t}`
    }, 'ns', { sleep: async () => {} }))
    const a = { ...item('sA:1', 'Keep this one.'), event: { ...item('sA:1', 'Keep this one.').event, sessionId: 'sA' } }
    const b = { ...item('sB:1', 'Slow message here.'), event: { ...item('sB:1', 'Slow message here.').event, sessionId: 'sB' } }
    c.decorate([a, b])
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toEqual(['sA:1'])
    c.forgetSession('sB')
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(done).toEqual(['sA:1']) // the late result of the closed session was not delivered
    expect(c.decorate([a])[0].translation.status).toBe('success') // other session untouched
  })
})

describe('TranslationCoordinator — user questions (bilingual bubble)', () => {
  // A real question turn carries the Codex turn id; it is still running while Codex answers.
  const question = (text: string, extra: Partial<TimelineItem> = {}): TimelineItem => ({
    ...item('q1', text, { kind: 'turn', upstreamId: 'turn-1', finalized: false, executionState: 'running' }),
    translation: { tier: 'T0', status: 'success', segments: [{ t: 'text', v: '你提交了新任务' }] },
    ...extra
  })

  it('translates an English question typed in the Codex window right away (no wait for the turn to end)', async () => {
    const { c, done, flush } = setup()
    expect(c.decorate([question('What are the purposes of the files in this folder?')])[0].translation.status).toBe('translating')
    await flush()
    expect(done).toEqual(['q1'])
    const [after] = c.decorate([question('What are the purposes of the files in this folder?')])
    expect(after.translation).toMatchObject({ status: 'success', tier: 'T2' })
    expect(after.translation.segments?.[0].v).toBe('【译】What are the purposes of the files in this folder?')
  })

  it('does not re-translate a question sent from the composer (the typed Chinese is known)', () => {
    const { c } = setup()
    const sent = question("The checkout page is too slow. Find out why, and don't change any code yet.", { userSource: '结账页面太慢了，帮我找出原因，先不要改代码。' })
    expect(c.decorate([sent])[0]).toBe(sent)
  })

  it('needs no translation for a question already in Chinese', () => {
    const { c } = setup()
    expect(c.decorate([question('这个文件夹里有什么？')])[0].translation.status).toBe('not-needed')
  })

  it('leaves dividers (turn cards without a Codex turn id) untouched', () => {
    const { c } = setup()
    const divider = { ...question(''), event: { ...question('').event, upstreamId: undefined, originalText: '' } }
    expect(c.decorate([divider])[0]).toBe(divider)
  })
})
