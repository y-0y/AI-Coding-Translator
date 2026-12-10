// Codex session names from $CODEX_HOME/session_index.jsonl (shape from the real file: { id, thread_name, updated_at }).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readCodexNames } from '../../src/main/sources/codex/codex-names'
import { SessionManager } from '../../src/main/sessions/session-manager'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import type { SessionUpdate } from '../../src/shared/types'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'act-names-'))
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))
const index = path.join(home, 'session_index.jsonl')
const line = (id: string, name: string) => JSON.stringify({ id, thread_name: name, updated_at: '2026-11-06T14:11:40.7495483Z' })

describe('Codex session names', () => {
  it('the last entry for a session wins; an empty name removes it; a half-written line is ignored', async () => {
    fs.writeFileSync(index, [line('a', '评估病情严重程度'), line('b', 'old'), line('b', '新名字'), line('c', 'x'), line('c', ''), '{"id":"d","thread_na'].join('\n'))
    const names = await readCodexNames(home)
    expect([...names]).toEqual([['a', '评估病情严重程度'], ['b', '新名字']])
  })

  it('is re-read when Codex appends a rename', async () => {
    fs.writeFileSync(index, line('a', 'first') + '\n')
    expect((await readCodexNames(home)).get('a')).toBe('first')
    fs.appendFileSync(index, line('a', 'renamed in Codex') + '\n')
    expect((await readCodexNames(home)).get('a')).toBe('renamed in Codex')
  })

  it('log sessions carry Codex names (Claude sessions never do)', async () => {
    const d = new Date()
    const day = path.join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
    fs.mkdirSync(day, { recursive: true })
    const id = '01a1b132-68ac-7a20-9935-000000000001'
    fs.writeFileSync(path.join(day, `rollout-x-${id}.jsonl`), [
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: 'C:\\p', originator: 'codex-tui', source: 'cli', thread_source: 'user' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', turn_id: 't', item: { type: 'UserMessage', id: 'u', content: [{ type: 'text', text: 'hello' }] } } })
    ].join('\n') + '\n')
    fs.appendFileSync(index, line(id, '结账页面排查') + '\n')
    const coordinator = new TranslationCoordinator(() => {})
    coordinator.configure(undefined, 'off')
    const updates: SessionUpdate[] = []
    const sm = new SessionManager((u) => updates.push(u), coordinator, { codexHome: home, claudeHome: path.join(home, 'no-claude') })
    const list = await sm.listLogSessions()
    expect(list.find((s) => s.id === id)).toMatchObject({ name: '结账页面排查', preview: 'hello' })
    const summary = await sm.attachLog('codex', id)
    if (typeof summary === 'string') throw new Error(summary)
    expect(summary.name).toBe('结账页面排查')
    await sm.dispose()
  })
})
