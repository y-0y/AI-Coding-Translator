import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { logActivity, readLogActivity } from '../../src/main/sources/logs/log-activity'

const line = (record: object): string => JSON.stringify(record)

describe('sidebar log activity', () => {
  it('uses the latest Codex turn boundary', () => {
    const start = line({ type: 'event_msg', payload: { type: 'task_started' } })
    const end = line({ type: 'event_msg', payload: { type: 'task_complete' } })
    expect(logActivity('codex', [end, start])).toBe('working')
    expect(logActivity('codex', [start, end])).toBe('idle')
    expect(logActivity('codex', [line({ type: 'response_item', payload: { type: 'task_started' } })])).toBe('unknown')
  })

  it('finds a Codex turn start outside the last 1 MiB and clears it on completion', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'act-sidebar-activity-'))
    const file = path.join(dir, 'rollout.jsonl')
    try {
      const start = line({ type: 'event_msg', payload: { type: 'task_started' } })
      const output = line({ type: 'event_msg', payload: { type: 'item_completed', output: 'x'.repeat(1100000) } })
      await fs.writeFile(file, start + '\n' + output + '\n')
      expect(await readLogActivity('codex', file, Date.now())).toBe('working')
      await fs.appendFile(file, line({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n')
      expect(await readLogActivity('codex', file, Date.now())).toBe('idle')
    } finally {
      await fs.unlink(file)
      await fs.rmdir(dir)
    }
  })

  it('recognizes Claude prompts and completed turns while ignoring sidechains', () => {
    const prompt = line({ type: 'user', message: { content: 'hello' } })
    const end = line({ type: 'system', subtype: 'turn_duration' })
    expect(logActivity('claude', [end, prompt])).toBe('working')
    expect(logActivity('claude', [prompt, end])).toBe('idle')
    expect(logActivity('claude', [prompt, line({ type: 'user', message: { content: '[Request interrupted by user]' } })])).toBe('idle')
    expect(logActivity('claude', [prompt, line({ type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } })])).toBe('idle')
    expect(logActivity('claude', [prompt, line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'thinking' }] } })])).toBe('working')
    expect(logActivity('claude', [line({ type: 'user', isSidechain: true, message: { content: 'hello' } })])).toBe('unknown')
  })

  // Real shape (Claude Code 2.x): a background task finished and Claude carries on without a new question.
  const notification = line({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>' } })
  const prompt = line({ type: 'user', message: { content: 'run the tests in the background' } })
  const answer = (text: string): string => line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } })
  const toolCall = (id: string, name: string): string => line({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input: {} }] } })
  const toolResult = (id: string): string => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })

  it('counts a turn Claude starts after a background task as running, until it ends', () => {
    expect(logActivity('claude', [prompt, answer('Started them.'), notification])).toBe('working')
    expect(logActivity('claude', [prompt, answer('Started them.'), notification, toolCall('t1', 'Read'), toolResult('t1')])).toBe('working')
    expect(logActivity('claude', [prompt, answer('Started them.'), notification, answer('All tests pass.')])).toBe('idle')
  })

  it('shows a question or plan waiting for the user as waiting, not running', () => {
    expect(logActivity('claude', [prompt, toolCall('q1', 'AskUserQuestion')])).toBe('waiting-user')
    expect(logActivity('claude', [prompt, toolCall('p1', 'ExitPlanMode')])).toBe('waiting-user')
    expect(logActivity('claude', [prompt, toolCall('q1', 'AskUserQuestion'), toolResult('q1')])).toBe('working')
    expect(logActivity('claude', [prompt, toolCall('q1', 'AskUserQuestion'), line({ type: 'user', message: { content: '[Request interrupted by user for tool use]' } })])).toBe('idle')
    // Any other pending tool may be running or waiting for permission: the log cannot tell, so it stays running.
    expect(logActivity('claude', [prompt, toolCall('b1', 'Bash')])).toBe('working')
  })
})
