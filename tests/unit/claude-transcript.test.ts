// Denial / interrupt in the interactive TUI: no hook is sent, the transcript records it.
// Fixture: the real (sanitized) transcript of the interactive e2e run (Claude Code 2.1.318).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ClaudeHookMapper } from '../../src/main/sources/claude/claude-mapper'
import { parseTranscriptLine, type TranscriptSignal } from '../../src/main/sources/claude/transcript-tail'
import { JsonlTail } from '../../src/main/sources/logs/jsonl-tail'
import type { TimelineItem } from '../../src/shared/types'

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'claude-transcript', 'denial-interactive.jsonl')
const lines = fs.readFileSync(FIXTURE, 'utf8').split('\n').filter((l) => l.trim())
const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')

describe('parseTranscriptLine', () => {
  it('finds exactly the denial and the interrupt in the real transcript, nothing else', () => {
    const signals = lines.flatMap(parseTranscriptLine)
    expect(signals).toEqual([{ type: 'rejected', toolUseId: 'toolu_01RHuBRZ9NJ9S5kLgX9feLJb' }, { type: 'interrupted' }])
  })

  it('ignores assistant text, thinking, API records, successful tool results and garbage', () => {
    expect(parseTranscriptLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }))).toEqual([])
    expect(parseTranscriptLine(JSON.stringify({ type: 'api-request-blob', message: { content: [{ type: 'tool_result', is_error: true, tool_use_id: 'x', content: "The user doesn't want to proceed with this tool use." }] } }))).toEqual([])
    expect(parseTranscriptLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, tool_use_id: 'x', content: 'Exit code 1' }] } }))).toEqual([])
    expect(parseTranscriptLine('{not json')).toEqual([])
  })
})

describe('Claude mapper with transcript signals', () => {
  // Hook payloads of the same interactive run (shape as received).
  const base = { session_id: 's', transcript_path: 'x', cwd: 'C:\\p' }
  const run = (m: ClaudeHookMapper): void => {
    m.handle({ ...base, hook_event_name: 'UserPromptSubmit', prompt_id: 'p1', prompt: 'Read hello.txt, then run node --version' })
    m.handle({ ...base, hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_use_id: 'toolu_01RHuBRZ9NJ9S5kLgX9feLJb', tool_input: { command: 'node --version', description: 'Print Node.js version' } })
    m.handle({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'PowerShell', tool_input: { command: 'node --version', description: 'Print Node.js version' } })
  }

  it('the denied command becomes "已拒绝" and the turn "被中断" — no longer waiting forever', () => {
    const m = new ClaudeHookMapper('s')
    run(m)
    expect(m.activity).toBe('waiting-user')
    for (const s of lines.flatMap(parseTranscriptLine)) (s.type === 'rejected' ? m.rejectTool(s.toolUseId) : m.interrupt())
    const cmd = m.snapshot().find((i) => i.event.toolName === 'PowerShell')!
    expect(cmd.event.executionState).toBe('cancelled')
    expect(zh(cmd)).toBe('已拒绝：运行命令 node --version（说明：Print Node.js version）')
    const turn = m.snapshot().find((i) => i.event.kind === 'turn')!
    expect(turn.event.executionState).toBe('cancelled')
    expect(zh(turn)).toBe('任务回合被中断')
    expect(m.activity).toBe('idle')
  })

  it('safety net: a new question closes a previous turn that never ended', () => {
    const m = new ClaudeHookMapper('s')
    run(m) // no transcript signal, no Stop
    m.handle({ ...base, hook_event_name: 'UserPromptSubmit', prompt_id: 'p2', prompt: 'next' })
    const [first] = m.snapshot().filter((i) => i.event.kind === 'turn')
    expect(first.event.executionState).toBe('unknown')
    expect(zh(first)).toContain('未正常结束')
    expect(m.snapshot().find((i) => i.event.toolName === 'PowerShell')!.event.executionState).toBe('unknown')
  })
})

describe('transcript tail (JsonlTail from the end, as ClaudeSource uses it)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'act-tail-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('follows from the current end, handles lines split across writes, and stops', async () => {
    const file = path.join(dir, 't.jsonl')
    fs.writeFileSync(file, lines.join('\n') + '\n') // history: must NOT be replayed
    const got: TranscriptSignal[] = []
    const tail = new JsonlTail((ls) => got.push(...ls.flatMap(parseTranscriptLine)))
    await tail.follow(file, false)
    const denial = lines.find((l) => l.includes("doesn't want to proceed"))!
    fs.appendFileSync(file, denial.slice(0, 40))
    await new Promise((r) => setTimeout(r, 600))
    expect(got).toEqual([]) // incomplete line
    fs.appendFileSync(file, denial.slice(40) + '\n')
    await new Promise((r) => setTimeout(r, 600))
    expect(got).toEqual([{ type: 'rejected', toolUseId: 'toolu_01RHuBRZ9NJ9S5kLgX9feLJb' }])
    tail.stop()
    fs.appendFileSync(file, denial + '\n')
    await new Promise((r) => setTimeout(r, 600))
    expect(got).toHaveLength(1)
  })
})
