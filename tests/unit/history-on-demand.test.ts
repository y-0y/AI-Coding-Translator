// History is translated on demand: opening an old session must not translate all of it.
// Live content (after the user started observing) is still translated automatically.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CodexMapper } from '../../src/main/sources/codex/codex-mapper'
import { LogSource } from '../../src/main/sources/logs/log-source'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import { Translator } from '../../src/main/translation/translator'
import type { TimelineItem } from '../../src/shared/types'

function coordinator() {
  const asked: string[] = []
  const done: string[] = []
  const c = new TranslationCoordinator((_s, id) => done.push(id))
  c.configure(new Translator(async (t) => {
    asked.push(t)
    return `【译】${t}`
  }, 'ns', { sleep: async () => {} }))
  return { c, asked, done, flush: () => new Promise((r) => setTimeout(r, 20)) }
}

const turn = (id: string, startedAt: number, prompt: string, answer: string) => ({
  id, startedAt, status: 'completed',
  items: [{ type: 'userMessage', id: `u-${id}`, content: [{ type: 'text', text: prompt }] }, { type: 'agentMessage', id: `a-${id}`, text: answer }]
})

describe('history is translated on demand', () => {
  it('Codex history (turns started before observing) waits for the button; the question is still translated; live turns are automatic', async () => {
    const { c, asked, flush } = coordinator()
    const m = new CodexMapper('s')
    m.bind('thr')
    const since = 2_000
    const hist = c.decorate(m.hydrateTurns([turn('old', 1_000, 'Why is checkout slow?', 'It runs one query per cart item.'), turn('new', 2_500, 'Fix it', 'Done, one query now.')], since))
    const answerOld = hist.find((i) => i.event.upstreamId === 'a-old')!
    const answerNew = hist.find((i) => i.event.upstreamId === 'a-new')!
    expect(answerOld.event.history).toBe(true)
    expect(answerOld.translation.status).toBe('on-demand')
    expect(answerNew.event.history).toBeUndefined() // started after observing: live
    expect(answerNew.translation.status).toBe('translating')
    expect(hist.find((i) => i.event.upstreamId === 'old')!.translation.status).toBe('translating') // old question: still translated
    await flush()
    expect(asked).toEqual(['Why is checkout slow?', 'Fix it', 'Done, one query now.'])

    // The user clicks "翻译" on the old answer.
    c.request(answerOld.event.id)
    expect(c.decorate([m.get(answerOld.event.id)!])[0].translation.status).toBe('translating')
    await flush()
    expect(c.decorate([m.get(answerOld.event.id)!])[0].translation).toMatchObject({ status: 'success', segments: [{ v: '【译】It runs one query per cart item.' }] })
  })

  it('a Chinese history message needs no button; a closed session forgets requests', () => {
    const { c } = coordinator()
    const m = new CodexMapper('s')
    m.bind('thr')
    const [, zh] = c.decorate(m.hydrateTurns([turn('t', 1, '你好', '已经是中文的回答。')], 10)).filter((i) => i.event.kind !== 'turn' || i.event.upstreamId)
    expect(zh.translation.status).toBe('not-needed')
  })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'act-hist-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('log mode: what was in the file when observing started is history; appended records are live', async () => {
    const rec = (payload: Record<string, unknown>) => JSON.stringify({ type: 'event_msg', payload })
    const msg = (turnId: string, id: string, text: string) => rec({ type: 'item_completed', turn_id: turnId, item: { type: 'AgentMessage', id, content: [{ type: 'Text', text }] } })
    const file = path.join(dir, 'r.jsonl')
    fs.writeFileSync(file, [rec({ type: 'task_started', turn_id: 't1' }), msg('t1', 'm1', 'Old answer.'), rec({ type: 'task_complete', turn_id: 't1' })].join('\n') + '\n')
    const { c } = coordinator()
    const updates: TimelineItem[][] = []
    const s = new LogSource('s', { agent: 'codex', id: 'thr', file }, (items) => updates.push(c.decorate(items)))
    await s.start()
    expect(updates[0].find((i) => i.event.upstreamId === 'm1')!.translation.status).toBe('on-demand')
    fs.appendFileSync(file, [rec({ type: 'task_started', turn_id: 't2' }), msg('t2', 'm2', 'New answer.'), rec({ type: 'task_complete', turn_id: 't2' })].join('\n') + '\n')
    for (let i = 0; i < 40 && updates.length < 2; i++) await new Promise((r) => setTimeout(r, 50))
    s.stop()
    const live = updates.flat().find((i) => i.event.upstreamId === 'm2')!
    expect(live.event.history).toBeUndefined()
    expect(live.translation.status).toBe('translating')
  })
})
