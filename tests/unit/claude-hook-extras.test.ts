// Claude Code sessions launched by the app (hook mode), checked against a real interactive run (2026-11-06):
// - after a turn the TUI sends SubagentStop (agent_type "") with no SubagentStart: it is not shown;
// - hooks carry only the question text, so pictures come from the transcript, matched by prompt_id
//   (the hook's prompt_id equals the transcript record's promptId);
// - visible progress lines (thinkingDisplay "updates") come from the transcript, shown once.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ClaudeSource } from '../../src/main/sources/claude/claude-source'
import { hookSessionExtras } from '../../src/main/sources/logs/claude-transcript'
import type { TimelineItem } from '../../src/shared/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'act-hook-extras-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const jsonl = (rs: unknown[]): string => rs.map((r) => JSON.stringify(r)).join('\n') + '\n'
const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 60 && !check(); i++) await new Promise((r) => setTimeout(r, 50))
}

describe('hook-mode Claude sessions: what only the transcript has', () => {
  it('ignores the stray SubagentStop the TUI sends after every turn', () => {
    const src = new ClaudeSource('s', () => {})
    const base = { session_id: 'sess', transcript_path: path.join(dir, 'none.jsonl'), cwd: 'C:\\p' }
    src.handle({ ...base, hook_event_name: 'UserPromptSubmit', prompt_id: 'p1', prompt: 'hi' })
    src.handle({ ...base, hook_event_name: 'MessageDisplay', message_id: 'm', index: 0, delta: 'Hello.', final: true })
    src.handle({ ...base, hook_event_name: 'Stop' })
    src.handle({ ...base, hook_event_name: 'SubagentStop', agent_id: 'a5c72301dc9f694b1', agent_type: '' })
    src.stop()
    expect(src.mapper.snapshot().map((i) => i.event.kind)).toEqual(['turn', 'final'])
  })

  it('pictures of the first question (already in the transcript) are attached; old denials / interrupts in it are not replayed; live progress lines are shown once', async () => {
    const file = path.join(dir, 'sess.jsonl')
    const meta = { sessionId: 'sess', cwd: 'C:\\p', isSidechain: false }
    fs.writeFileSync(file, jsonl([
      // History of a resumed conversation: must not affect the current turn.
      { ...meta, type: 'user', uuid: 'old', promptId: 'p0', message: { role: 'user', content: 'old question' } },
      { ...meta, type: 'user', uuid: 'old2', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
      // The current question, written before the app follows the file.
      { ...meta, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: [{ type: 'text', text: '[Image #1] What is wrong here?' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] } }
    ]))
    const updates: TimelineItem[][] = []
    const src = new ClaudeSource('s', (items) => updates.push(items))
    const base = { session_id: 'sess', transcript_path: file, cwd: 'C:\\p' }
    src.handle({ ...base, hook_event_name: 'UserPromptSubmit', prompt_id: 'p1', prompt: '[Image #1] What is wrong here?' })
    const turn = () => src.mapper.snapshot().find((i) => i.event.kind === 'turn')!
    await until(() => !!turn().event.images)
    expect(turn().event.images).toEqual([{ src: `data:image/png;base64,${PNG}` }])
    expect(turn().event.executionState).toBe('running') // the old interrupt was not replayed

    // Live: a visible progress line, then the same text again (e.g. also via a hook): shown once.
    const update = { ...meta, type: 'assistant', uuid: 'a1', thinkingDisplay: 'updates', message: { id: 'm1', content: [{ type: 'thinking', thinking: 'Reading the error first.', signature: 's' }], stop_reason: 'tool_use' } }
    fs.appendFileSync(file, jsonl([update, { ...meta, type: 'assistant', uuid: 'a2', message: { id: 'm2', content: [{ type: 'thinking', thinking: 'SECRET hidden reasoning', signature: 's' }] } }]))
    await until(() => src.mapper.snapshot().some((i) => i.event.progress))
    src.handle({ ...base, hook_event_name: 'MessageDisplay', message_id: 'a1:0', index: 0, delta: 'Reading the error first.', final: true, progress: true })
    src.stop()
    const progress = src.mapper.snapshot().filter((i) => i.event.progress)
    expect(progress.map((i) => i.event.originalText)).toEqual(['Reading the error first.'])
    expect(JSON.stringify(src.mapper.snapshot())).not.toContain('SECRET')
  })
})

describe('hook-mode Claude sessions: background command completions', () => {
  const notice = '<task-notification>\n<task-id>bpj9w8sxe</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>C:/Temp/tasks/bpj9w8sxe.output</output-file>\n<status>completed</status>\n<summary>Background command completed</summary>\n</task-notification>'
  const completion = { id: 'bpj9w8sxe', status: 'completed', outputFile: 'C:/Temp/tasks/bpj9w8sxe.output' }

  it('reads a completion absorbed mid-turn from its queue-operation record (task id, status and output file only)', () => {
    const enqueue = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: '2026-11-15T09:18:59.911Z', sessionId: 's', content: notice })
    expect(hookSessionExtras(enqueue)).toEqual([{ type: 'background', completion }])
    // The removal repeats the same notice; other queued content (a typed message) is not a completion.
    expect(hookSessionExtras(JSON.stringify({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', content: notice }))).toEqual([])
    expect(hookSessionExtras(JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: 'please also run the linter' }))).toEqual([])
  })

  it('still reads the usual completion written as a user record', () => {
    expect(hookSessionExtras(JSON.stringify({ type: 'user', message: { role: 'user', content: notice } }))).toEqual([{ type: 'background', completion }])
  })
})
