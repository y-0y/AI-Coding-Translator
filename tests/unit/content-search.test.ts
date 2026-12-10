// Full-text search reads the same visible text the timeline shows, across the whole record.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { clearSearchCache, searchSessions } from '../../src/main/sources/logs/content-search'
import type { LogHomes } from '../../src/main/sources/logs/log-discovery'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'act-search-'))
afterAll(() => fsp.rm(root, { recursive: true, force: true }))
beforeEach(() => clearSearchCache())

const jsonl = (records: unknown[]): string => records.map((r) => JSON.stringify(r)).join('\n') + '\n'
const THREAD = '01a1a163-2310-7000-8000-000000000001'
const codexMeta = { timestamp: '2026-11-04T05:00:00.000Z', type: 'session_meta', payload: { id: THREAD, cwd: 'C:\\proj', originator: 'Codex Desktop', cli_version: '0.166.0', source: 'vscode', thread_source: 'user' } }
const ev = (payload: Record<string, unknown>) => ({ timestamp: '2026-11-04T05:00:01.000Z', type: 'event_msg', payload })
const done = (turn: string, item: Record<string, unknown>) => ev({ type: 'item_completed', thread_id: THREAD, turn_id: turn, item })
const userMsg = (id: string, text: string) => ({ type: 'UserMessage', id, client_id: 'c', content: [{ type: 'text', text, text_elements: [] }] })
const codexTurn = (turn: string, prompt: string, answer: string) => [
  ev({ type: 'task_started', turn_id: turn }),
  done(turn, userMsg(`u-${turn}`, prompt)),
  done(turn, { type: 'AgentMessage', id: `m-${turn}`, content: [{ type: 'Text', text: answer }], phase: 'final' }),
  ev({ type: 'task_complete', turn_id: turn, last_agent_message: null })
]

async function homes(): Promise<LogHomes> {
  const codexHome = path.join(root, 'codex')
  await fsp.mkdir(path.join(codexHome, 'sessions', '2026', '12', '05'), { recursive: true })
  const piSessions = path.join(root, 'pi')
  await fsp.mkdir(path.join(piSessions, '--project--'), { recursive: true })
  return { codexHome, claudeHome: path.join(root, 'claude'), piSessions }
}

describe('content search', () => {
  it('finds a phrase in the first turn of a long Codex session and never indexes hidden records', async () => {
    const h = await homes()
    const file = path.join(h.codexHome, 'sessions', '2026', '12', '05', 'rollout-2026-12-05T01-00-00-01a1a163-2310-7000-8000-000000000001.jsonl')
    const turns = Array.from({ length: 25 }, (_, i) => codexTurn(`t${i}`, i === 0 ? '最早的提问：奇异值分解' : `问题 ${i}`, `回答 ${i}`))
    fs.writeFileSync(file, jsonl([
      codexMeta,
      { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'SECRET developer instructions' }] } },
      ...turns.flat(),
      done('t0', { type: 'Reasoning', id: 'r0', summary_text: ['SECRET reasoning'], raw_content: ['SECRET raw'] })
    ]))

    const found = await searchSessions(h, '奇异值')
    expect(found.hits).toHaveLength(1)
    expect(found.hits[0]).toMatchObject({ agent: 'codex', id: THREAD, role: 'question' })
    expect(found.hits[0].snippet).toContain('奇异值分解')
    expect(found.indexed).toBeGreaterThan(0)

    // The second pass reads the cache: nothing new to index.
    expect((await searchSessions(h, '奇异值')).indexed).toBe(0)
    expect((await searchSessions(h, 'SECRET')).hits).toEqual([])
    expect((await searchSessions(h, 'x')).hits).toEqual([]) // shorter than two characters
    expect((await searchSessions(h, '回答 2')).hits.length).toBeGreaterThan(0)
  })

  it('searches Pi questions and answers, but not thinking blocks or tool results', async () => {
    const h = await homes()
    const timestamp = new Date().toISOString()
    const id = 'pi.search-session'
    const entry = (recordId: string, parentId: string | null, message: Record<string, unknown>) => ({ type: 'message', id: recordId, parentId, timestamp, message })
    const file = path.join(h.piSessions!, '--project--', 'session.jsonl')
    fs.writeFileSync(file, jsonl([
      { type: 'session', version: 3, id, timestamp, cwd: 'C:/example' },
      entry('system', null, { role: 'system', content: 'private system content' }),
      entry('q', 'system', { role: 'user', content: [{ type: 'text', text: '为什么矩阵括号不拉伸' }] }),
      entry('call', 'q', { role: 'assistant', stopReason: 'toolUse', content: [{ type: 'thinking', thinking: 'private reasoning about brackets' }, { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { secret: 'private arguments' } }] }),
      entry('result', 'call', { role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', isError: false, content: [{ type: 'text', text: 'private result' }] }),
      entry('a', 'result', { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: '因为浏览器没有数学字体' }] })
    ]))

    const hits = await searchSessions(h, '括号')
    expect(hits.hits.map((hit) => hit.role)).toEqual(['question'])
    expect(hits.hits[0]).toMatchObject({ agent: 'pi', id, cwd: 'C:/example' })
    expect((await searchSessions(h, '数学字体')).hits.map((hit) => hit.role)).toEqual(['answer'])
    expect((await searchSessions(h, 'private')).hits).toEqual([])
  })

  it('returns at most three hits per session, newest session first', async () => {
    const h = await homes()
    const timestamp = new Date().toISOString()
    const rows: unknown[] = [{ type: 'session', version: 3, id: 'pi.many', timestamp, cwd: 'C:/example' }]
    let parent: string | null = null
    for (let i = 0; i < 6; i++) {
      rows.push({ type: 'message', id: `q${i}`, parentId: parent, timestamp, message: { role: 'user', content: [{ type: 'text', text: `重复的关键词 第 ${i} 次` }] } })
      parent = `q${i}`
    }
    fs.writeFileSync(path.join(h.piSessions!, '--project--', 'many.jsonl'), jsonl(rows))
    const hits = await searchSessions(h, '重复的关键词')
    expect(hits.hits).toHaveLength(3)
    expect(hits.hits.every((hit) => hit.agent === 'pi' && hit.id === 'pi.many')).toBe(true)
  })
})
