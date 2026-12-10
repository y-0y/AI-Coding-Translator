// Pictures in user questions are shown as images, never as "[image]" text, and never sent for translation.
// Shapes: Claude transcript image blocks ({type:'image', source:{type:'base64', media_type, data}}),
// Codex rollout `local_image` {path}, App Server UserInput `localImage` {path} / `image` {url}
// (installed CLI schema, spikes/s0/codex-schema/v2/UserInput.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CodexMapper } from '../../src/main/sources/codex/codex-mapper'
import { LogSource } from '../../src/main/sources/logs/log-source'
import { loadImageFile } from '../../src/main/sessions/prompt-image'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import { Translator } from '../../src/main/translation/translator'
import type { TimelineItem } from '../../src/shared/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'act-img-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
// 1x1 transparent PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const jsonl = (rs: unknown[]): string => rs.map((r) => JSON.stringify(r)).join('\n') + '\n'

async function read(agent: 'codex' | 'claude', records: unknown[]): Promise<TimelineItem[]> {
  const file = path.join(dir, `${agent}-${Math.random()}.jsonl`)
  fs.writeFileSync(file, jsonl(records))
  let items: TimelineItem[] = []
  const s = new LogSource('s', { agent, id: 'x', file }, (i) => (items = i))
  await s.start()
  s.stop()
  return items
}

describe('pictures in user questions', () => {
  it('Claude: pasted images become data: URLs; the text keeps only what the user typed; translation gets text only', async () => {
    const items = await read('claude', [
      { type: 'user', sessionId: 's', uuid: 'u1', promptId: 'p1', cwd: 'C:\p', message: { role: 'user', content: [
        { type: 'text', text: '[Image #1] Why does this page look broken?' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
        { type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: 'PHN2Zz4=' } } // not an allowed type
      ] } }
    ])
    const turn = items.find((i) => i.event.kind === 'turn')!
    expect(turn.event.originalText).toBe('[Image #1] Why does this page look broken?')
    expect(turn.event.images).toEqual([{ src: `data:image/png;base64,${PNG}` }])
    const asked: string[] = []
    const c = new TranslationCoordinator(() => {})
    c.configure(new Translator(async (t) => (asked.push(t), t), 'ns', { sleep: async () => {} }))
    c.decorate([turn])
    await new Promise((r) => setTimeout(r, 20))
    expect(asked.join('')).not.toContain(PNG)
  })

  it('Claude: an image-only question is still a question', async () => {
    const items = await read('claude', [{ type: 'user', sessionId: 's', uuid: 'u1', message: { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PNG } }] } }])
    const turn = items.find((i) => i.event.kind === 'turn')!
    expect(turn.event).toMatchObject({ originalText: '', images: [{ src: `data:image/jpeg;base64,${PNG}` }] })
  })

  it('Codex rollout: local_image becomes a local file reference, not "[local_image]"', async () => {
    const ev = (payload: Record<string, unknown>) => ({ type: 'event_msg', payload })
    const items = await read('codex', [
      ev({ type: 'task_started', turn_id: 't1' }),
      ev({ type: 'item_completed', turn_id: 't1', item: { type: 'UserMessage', id: 'u1', content: [{ type: 'text', text: 'What is wrong here?' }, { type: 'local_image', path: 'C:\Temp\codex-clipboard-1.png' }] } })
    ])
    const turn = items.find((i) => i.event.kind === 'turn')!
    expect(turn.event.originalText).toBe('What is wrong here?')
    expect(turn.event.images).toEqual([{ path: 'C:\Temp\codex-clipboard-1.png' }])
  })

  it('Codex App Server: localImage and inline data: images are kept; remote URLs are never fetched', () => {
    const m = new CodexMapper('s')
    m.bind('thr')
    m.handle({ method: 'turn/started', params: { threadId: 'thr', turn: { id: 't' } } })
    const [turn] = m.handle({ method: 'item/completed', params: { threadId: 'thr', turnId: 't', item: { type: 'userMessage', id: 'u', content: [
      { type: 'text', text: 'Look', text_elements: [] },
      { type: 'localImage', path: 'C:\a.png' },
      { type: 'image', url: `data:image/png;base64,${PNG}` },
      { type: 'image', url: 'https://example.com/x.png' }
    ] } } })
    expect(turn.event.originalText).toBe('Look')
    expect(turn.event.images).toEqual([{ path: 'C:\a.png' }, { src: `data:image/png;base64,${PNG}` }])
  })

  it('local files: image files load as data: URLs; missing files and non-images do not', async () => {
    const png = path.join(dir, 'shot.png')
    fs.writeFileSync(png, Buffer.from(PNG, 'base64'))
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'secret')
    expect(await loadImageFile(png)).toBe(`data:image/png;base64,${PNG}`)
    expect(await loadImageFile(path.join(dir, 'gone.png'))).toBeNull()
    expect(await loadImageFile(path.join(dir, 'notes.txt'))).toBeNull()
  })
})
