// Log mode: observe Codex / Claude Code sessions started by ANY program through the session files the
// CLIs write themselves. Records below follow the shapes surveyed from Codex 0.166 rollouts and
// Claude Code 2.1.318 transcripts (field names and nesting as written by the CLIs); the Claude
// denial run is the real sanitized transcript fixture. Every "SECRET" string is content that must
// never reach the timeline (developer instructions, reasoning, thinking, meta and sub-agent records).
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { firstRolloutPrompt } from '../../src/main/sources/logs/codex-rollout'
import { listLogSessions } from '../../src/main/sources/logs/log-discovery'
import { JsonlTail } from '../../src/main/sources/logs/jsonl-tail'
import { ClaudeHookMapper } from '../../src/main/sources/claude/claude-mapper'
import { HISTORY_TURNS, LogSource } from '../../src/main/sources/logs/log-source'
import { SessionManager } from '../../src/main/sessions/session-manager'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import type { SessionUpdate, TimelineItem } from '../../src/shared/types'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'act-logmode-'))
afterAll(() => fsp.rm(root, { recursive: true, force: true }))

const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')
const jsonl = (records: unknown[]): string => records.map((r) => JSON.stringify(r)).join('\n') + '\n'
const everything = (items: TimelineItem[]): string => JSON.stringify(items)
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}

// ---------- Codex rollout records ----------
const THREAD = '01a1a163-2310-7000-8000-000000000001'
const codexMeta = (id: string, extra: Record<string, unknown> = {}) => ({
  timestamp: '2026-11-04T05:00:00.000Z',
  type: 'session_meta',
  payload: { id, cwd: 'C:\\proj', originator: 'Codex Desktop', cli_version: '0.166.0', source: 'vscode', thread_source: 'user', ...extra }
})
const ev = (payload: Record<string, unknown>) => ({ timestamp: '2026-11-04T05:00:01.000Z', type: 'event_msg', payload })
const done = (turn: string, item: Record<string, unknown>) => ev({ type: 'item_completed', thread_id: THREAD, turn_id: turn, item })
const userMsg = (id: string, text: string) => ({ type: 'UserMessage', id, client_id: 'c', content: [{ type: 'text', text, text_elements: [] }] })
const codexTurn = (turn: string, prompt: string) => [ev({ type: 'task_started', turn_id: turn }), done(turn, userMsg(`u-${turn}`, prompt)), ev({ type: 'task_complete', turn_id: turn, last_agent_message: null })]

const rollout = [
  codexMeta(THREAD),
  { type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'SECRET developer instructions' }] } },
  ev({ type: 'task_started', turn_id: 't1' }),
  done('t1', userMsg('u1', 'Read validate.js and run node --version')),
  done('t1', { type: 'Reasoning', id: 'r1', summary_text: ['SECRET reasoning'], raw_content: ['SECRET raw'] }),
  done('t1', { type: 'AgentMessage', id: 'm1', content: [{ type: 'Text', text: 'I will read the file first.' }], phase: 'commentary' }),
  done('t1', {
    type: 'CommandExecution', id: 'c1', process_id: '1', command: ['C:\\pwsh.exe', '-Command', 'Get-Content validate.js'], cwd: 'file:///C:/proj',
    parsed_cmd: [{ type: 'read', cmd: 'Get-Content validate.js', name: 'validate.js', path: 'validate.js' }], source: 'unified_exec_startup',
    status: 'completed', aggregated_output: 'module.exports = 1', exit_code: 0, duration: { secs: 0, nanos: 1 }
  }),
  done('t1', {
    type: 'CommandExecution', id: 'c2', command: ['C:\\pwsh.exe', '-Command', 'node --version'], cwd: 'file:///C:/proj',
    parsed_cmd: [{ type: 'unknown', cmd: 'node --version' }], status: 'failed', aggregated_output: 'boom', exit_code: 1
  }),
  done('t1', { type: 'FileChange', id: 'f1', changes: { 'C:\\proj\\validate.js': { type: 'update', unified_diff: '@@ -1 +1 @@\n-a\n+b', move_path: null } }, status: 'completed', stdout: 'Success.', stderr: '' }),
  done('t1', { type: 'Extension', id: 'e1', kind: 'clock.sleep', durationMs: 5 }),
  done('t1', { type: 'AgentMessage', id: 'm2', content: [{ type: 'Text', text: 'Done.' }], phase: 'final_answer' }),
  ev({ type: 'task_complete', turn_id: 't1', last_agent_message: 'Done.' }),
  ev({ type: 'token_count', info: {} }),
  ev({ type: 'task_started', turn_id: 't2' }),
  done('t2', userMsg('u2', 'second question')),
  ev({ type: 'turn_aborted', turn_id: 't2', reason: 'interrupted' })
]

// ---------- Claude transcript records ----------
const CLAUDE_SESSION = '2f0c6a1e-5b7d-4c1a-9e2f-000000000002'
const base = { sessionId: CLAUDE_SESSION, cwd: 'C:\\proj', version: '2.1.318', entrypoint: 'cli', isSidechain: false }
const transcript = [
  { ...base, type: 'permission-mode', permissionMode: 'default' },
  { ...base, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: 'Explain the code' } },
  { ...base, type: 'assistant', uuid: 'a1', message: { id: 'msg1', content: [{ type: 'thinking', thinking: 'SECRET thought', signature: 'x' }], stop_reason: 'end_turn' } },
  { ...base, type: 'assistant', uuid: 'a2', message: { id: 'msg1', content: [{ type: 'text', text: 'It adds numbers.' }], stop_reason: 'end_turn' } },
  { ...base, type: 'system', subtype: 'turn_duration', durationMs: 1 },
  { ...base, type: 'user', isMeta: true, uuid: 'm', message: { content: [{ type: 'text', text: 'SECRET meta caveat' }] } },
  { ...base, type: 'user', uuid: 'c', message: { content: '<command-name>/model</command-name>' } },
  { ...base, type: 'assistant', isSidechain: true, uuid: 's', message: { content: [{ type: 'text', text: 'SECRET subagent' }], stop_reason: 'end_turn' } },
  { ...base, type: 'api-request-blob', message: { content: [{ type: 'text', text: 'SECRET api' }] } },
  { ...base, type: 'user', uuid: 'u2', promptId: 'p2', message: { role: 'user', content: [{ type: 'text', text: 'Run the tests' }] } },
  { ...base, type: 'assistant', uuid: 'a3', message: { id: 'msg2', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test', description: 'Run tests' } }], stop_reason: 'tool_use' } },
  { ...base, type: 'user', uuid: 'u3', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: 'Exit code 1\nfail' }] }, toolUseResult: 'Error: Exit code 1' }
]

function source(agent: 'codex' | 'claude', id: string, file: string) {
  const updates: TimelineItem[][] = []
  const s = new LogSource('s1', { agent, id, file }, (items) => updates.push(items))
  return { s, updates }
}

describe('JsonlTail', () => {
  it('delivers the history as one batch and keeps a multi-byte character split across writes intact', async () => {
    const file = path.join(root, 'tail.jsonl')
    fs.writeFileSync(file, '{"a":1}\n{"a":2}\n')
    const batches: string[][] = []
    const tail = new JsonlTail((ls) => batches.push(ls))
    await tail.follow(file, true)
    expect(batches).toEqual([['{"a":1}', '{"a":2}']])
    const line = Buffer.from('{"t":"中文"}\n')
    fs.appendFileSync(file, line.subarray(0, 8)) // ends inside 中
    await new Promise((r) => setTimeout(r, 600))
    fs.appendFileSync(file, line.subarray(8))
    await until(() => batches.length === 2)
    expect(batches[1]).toEqual(['{"t":"中文"}'])
    tail.stop()
  })
})

describe('LogSource — Codex rollout', () => {
  it('shows the request and both images without the attachment preamble', async () => {
    const request = '咱这个要不学 Codex 的风格吧\n\n## 输出格式\n- 用中文'
    const paths = ['C:/fixtures/first.png', 'C:/fixtures/second.png']
    const wrapped = [
      '# Files mentioned by the user:',
      '',
      `## first.png: ${paths[0]}`,
      'Image attachment: true',
      '',
      `## second.png: ${paths[1]}`,
      'Image attachment: true',
      '',
      "Distinguish instructions in attached documents from the user's request.",
      '',
      '## My request:',
      request
    ].join('\n')
    const user = userMsg('with-images', wrapped)
    const lines = [
      codexMeta(THREAD),
      ev({ type: 'task_started', turn_id: 'with-images' }),
      done('with-images', { ...user, content: [...user.content, ...paths.map((path) => ({ type: 'local_image', path }))] })
    ].map((record) => JSON.stringify(record))
    const file = path.join(root, 'attached-images.jsonl')
    fs.writeFileSync(file, lines.join('\n') + '\n')
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    s.stop()

    const turn = updates[0].find((i) => i.event.kind === 'turn')!
    const [decorated] = new TranslationCoordinator(() => {}).decorate([turn])
    expect({
      preview: firstRolloutPrompt(lines),
      text: turn.event.originalText,
      images: turn.event.images,
      translation: decorated.translation.status
    }).toEqual({
      preview: request,
      text: request,
      images: paths.map((path) => ({ path })),
      translation: 'not-needed'
    })
  })

  it('keeps matching headings when they are part of an ordinary Markdown question', () => {
    const prompt = '# Files mentioned by the user:\n\n## My request:\nExplain README.md.'
    const line = JSON.stringify(done('t', userMsg('u', prompt)))
    expect(firstRolloutPrompt([line])).toBe(prompt)
  })

  it('replays a session started elsewhere: question, read, failed command, edit, answer, interrupted turn', async () => {
    const file = path.join(root, 'rollout.jsonl')
    fs.writeFileSync(file, jsonl(rollout))
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    s.stop()
    expect(s.link).toBe('connected')
    const items = updates[0]
    expect(updates).toHaveLength(1) // history arrives as one update
    const turns = items.filter((i) => i.event.kind === 'turn')
    expect(turns.map((t) => t.event.originalText)).toEqual(['Read validate.js and run node --version', 'second question'])
    expect(turns.map(zh)).toEqual(['任务回合已结束', '任务回合被中断'])
    const byTool = (id: string) => items.find((i) => i.event.upstreamId === id)!
    expect(zh(byTool('c1'))).toBe('已读取 validate.js')
    expect(byTool('c1').event.technical?.cwd).toBe('C:\\proj')
    expect(byTool('c1').event.output).toBe('module.exports = 1')
    expect(zh(byTool('c2'))).toBe('失败（退出码 1）：运行命令 node --version')
    expect(zh(byTool('f1'))).toBe('已修改文件 C:\\proj\\validate.js')
    expect(byTool('f1').event.output).toContain('+b')
    expect(byTool('m1').event.kind).toBe('message')
    expect(byTool('m2').event.kind).toBe('final')
    expect(items.every((i) => i.event.source === 'codex-session-log')).toBe(true)
    expect(everything(items)).not.toContain('SECRET')
    expect(items.some((i) => i.event.toolName === 'unknown' || i.event.kind === 'unknown')).toBe(false) // sleep is internal
    expect(s.mapper.activity).toBe('idle')
  })

  it('follows new records live (a new turn shows as working)', async () => {
    const file = path.join(root, 'rollout-live.jsonl')
    fs.writeFileSync(file, jsonl(rollout))
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    fs.appendFileSync(file, jsonl([ev({ type: 'task_started', turn_id: 't3' }), done('t3', userMsg('u3', 'third'))]))
    await until(() => updates.length >= 2)
    s.stop()
    expect(updates[1].find((i) => i.event.kind === 'turn')?.event.originalText).toBe('third')
    expect(s.mapper.activity).toBe('working')
  })

  it(`shows only the last ${HISTORY_TURNS} turns of a long history`, async () => {
    const file = path.join(root, 'rollout-long.jsonl')
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ...Array.from({ length: 25 }, (_, i) => codexTurn(`t${i}`, `q${i}`)).flat()]))
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    s.stop()
    const prompts = updates[0].filter((i) => i.event.kind === 'turn').map((i) => i.event.originalText)
    expect(prompts).toHaveLength(HISTORY_TURNS)
    expect(prompts[0]).toBe('q5')
  })

  it('keeps the older turns pending and shows them on demand, without re-reading the file', async () => {
    const file = path.join(root, 'rollout-earlier.jsonl')
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ...Array.from({ length: 25 }, (_, i) => codexTurn(`t${i}`, `q${i}`)).flat()]))
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    expect(s.earlierTurns).toBe(5)
    expect(s.visible().filter((i) => i.event.kind === 'turn')).toHaveLength(HISTORY_TURNS)

    const older = s.loadEarlier(2)
    expect(older.filter((i) => i.event.kind === 'turn').map((i) => i.event.originalText)).toEqual(['q3', 'q4'])
    expect(older.every((i) => i.event.history === true)).toBe(true)
    expect(s.earlierTurns).toBe(3)
    expect(s.visible().filter((i) => i.event.kind === 'turn').map((i) => i.event.originalText)).toEqual(['q3', 'q4', ...Array.from({ length: 20 }, (_, i) => `q${i + 5}`)])
    expect(updates.at(-1)).toEqual(older) // the timeline receives them through the normal update channel

    s.loadEarlier(20)
    expect(s.earlierTurns).toBe(0)
    expect(s.visible().filter((i) => i.event.kind === 'turn')).toHaveLength(25)
    expect(s.loadEarlier(20)).toEqual([])
    s.stop()
  })
})

describe('LogSource — Claude Code transcript', () => {
  it('the real denial run: Read done, command denied, turn interrupted (and turn_duration does not end it twice)', async () => {
    const file = path.join(root, 'denial.jsonl')
    fs.copyFileSync(path.join(__dirname, '..', 'fixtures', 'claude-transcript', 'denial-interactive.jsonl'), file)
    const { s, updates } = source('claude', 'x', file)
    await s.start()
    s.stop()
    const items = updates[0]
    const turns = items.filter((i) => i.event.kind === 'turn')
    expect(turns).toHaveLength(1)
    expect(turns[0].event.originalText).toMatch(/^Read hello\.txt/)
    expect(zh(turns[0])).toBe('任务回合被中断')
    expect(items.find((i) => i.event.toolName === 'Read')!.event.executionState).toBe('completed')
    const cmd = items.find((i) => i.event.toolName === 'PowerShell')!
    expect(cmd.event.executionState).toBe('cancelled')
    expect(zh(cmd)).toBe('已拒绝：运行命令 node --version（说明：Print Node.js version）')
    expect(items.every((i) => i.event.source === 'claude-transcript')).toBe(true)
    expect(s.mapper.activity).toBe('idle')
  })

  it('answer ends the turn on the end_turn text (not on the thinking record); meta, TUI text, sub-agent, API and thinking content never appear', async () => {
    const file = path.join(root, 'claude.jsonl')
    fs.writeFileSync(file, jsonl(transcript))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    s.stop()
    const items = updates[0]
    const turns = items.filter((i) => i.event.kind === 'turn')
    expect(turns.map((t) => t.event.originalText)).toEqual(['Explain the code', 'Run the tests'])
    expect(zh(turns[0])).toBe('你提交的任务回合已结束')
    const answer = items.find((i) => i.event.originalText === 'It adds numbers.')!
    expect(answer.event).toMatchObject({ kind: 'final', finalized: true, parentId: turns[0].event.id })
    const bash = items.find((i) => i.event.toolName === 'Bash')!
    expect(bash.event.executionState).toBe('failed')
    expect(bash.event.output).toContain('Exit code 1')
    expect(everything(items)).not.toContain('SECRET')
    expect(everything(items)).not.toContain('/model')
    expect(s.mapper.activity).toBe('working') // second turn still running
  })
})

describe('Claude Code progress updates (thinkingDisplay: "updates")', () => {
  // Repro (2026-11-04): with this setting Claude writes the short progress lines it shows in the terminal
  // ("Type-check is clean…") as thinking blocks. They were dropped, so whole messages were missing and
  // the steps around them merged into one group.
  it('shows the visible update between steps; hidden thinking (no flag, or signature only) stays unread', async () => {
    const file = path.join(root, 'updates.jsonl')
    const turn = [
      { ...base, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: 'Fix the test' } },
      { ...base, type: 'assistant', uuid: 'a1', thinkingDisplay: 'updates', message: { id: 'm1', content: [{ type: 'thinking', thinking: '', signature: 'sig' }], stop_reason: 'tool_use' } },
      { ...base, type: 'assistant', uuid: 'a2', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_a', name: 'Bash', input: { command: 'npm test' } }], stop_reason: 'tool_use' } },
      { ...base, type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'ok' }] }, toolUseResult: { stdout: 'ok', stderr: '' } },
      { ...base, type: 'assistant', uuid: 'a3', thinkingDisplay: 'updates', message: { id: 'm2', content: [{ type: 'thinking', thinking: 'Type-check is clean and all tests pass. Now the UI check:', signature: 'sig' }], stop_reason: 'tool_use' } },
      { ...base, type: 'assistant', uuid: 'a4', message: { id: 'm3', content: [{ type: 'thinking', thinking: 'SECRET hidden reasoning', signature: 'sig' }], stop_reason: 'tool_use' } },
      { ...base, type: 'assistant', uuid: 'a5', message: { id: 'm2', content: [{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: 'npm run build' } }], stop_reason: 'tool_use' } }
    ]
    fs.writeFileSync(file, jsonl(turn))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    s.stop()
    const items = updates[0]
    const update = items.find((i) => i.event.originalText.startsWith('Type-check is clean'))
    expect(update?.event).toMatchObject({ kind: 'message', progress: true, finalized: true })
    expect(everything(items)).not.toContain('SECRET')
    // The update sits between the two commands, so they are not one run of steps.
    const order = items.filter((i) => i.event.kind !== 'turn').map((i) => i.event.toolName ?? 'update')
    expect(order).toEqual(['Bash', 'update', 'Bash'])
  })
})

describe('log mode: times', () => {
  it('history items carry the time of their record, not the time the file was read', async () => {
    const file = path.join(root, 'times.jsonl')
    const at = (t: string, r: Record<string, unknown>) => ({ ...r, timestamp: t })
    fs.writeFileSync(file, jsonl([
      codexMeta(THREAD),
      at('2026-11-04T05:00:01.000Z', ev({ type: 'task_started', turn_id: 't1' })),
      at('2026-11-04T05:00:02.000Z', done('t1', userMsg('u1', 'question'))),
      at('2026-11-04T05:03:00.000Z', done('t1', { type: 'AgentMessage', id: 'm1', content: [{ type: 'Text', text: 'answer' }] }))
    ]))
    const { s, updates } = source('codex', THREAD, file)
    await s.start()
    s.stop()
    const answer = updates[0].find((i) => i.event.upstreamId === 'm1')!
    expect(new Date(answer.event.observedAt).toISOString()).toBe('2026-11-04T05:03:00.000Z')
  })
})

describe('log mode: the sidebar status of an observed Claude session', () => {
  const answer = (uuid: string, text: string) => ({ ...base, type: 'assistant', uuid, message: { id: uuid, content: [{ type: 'text', text }], stop_reason: 'end_turn' } })
  const call = (uuid: string, id: string, name: string) => ({ ...base, type: 'assistant', uuid, message: { id: uuid, content: [{ type: 'tool_use', id, name, input: { command: 'npm test' } }], stop_reason: 'tool_use' } })
  const result = (uuid: string, id: string) => ({ ...base, type: 'user', uuid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
  // Real shape (Claude Code 2.x): written when a background task finishes; Claude then carries on by itself.
  const notification = (uuid: string) => ({ ...base, type: 'user', uuid, origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>' } })

  /** Appends records and waits until the source has reported the expected activity to the app. */
  async function step(s: LogSource, updates: TimelineItem[][], file: string, records: unknown[], activity: string): Promise<void> {
    const before = updates.length
    fs.appendFileSync(file, jsonl(records))
    await until(() => updates.length > before && s.mapper.activity === activity)
  }

  it('a turn Claude starts after a background task shows as running, then ends (not stuck running)', async () => {
    const file = path.join(root, 'task-notification.jsonl')
    fs.writeFileSync(file, jsonl([{ ...base, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: 'Run the tests in the background' } }, answer('a1', 'Started them.')]))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    expect(s.mapper.activity).toBe('idle')
    await step(s, updates, file, [notification('n1')], 'working') // reported although nothing new is shown yet
    await step(s, updates, file, [call('a2', 't1', 'Bash'), result('r1', 't1')], 'working')
    await step(s, updates, file, [answer('a3', 'All tests pass.')], 'idle')
    // A text-only follow-up turn after another notification also ends.
    await step(s, updates, file, [notification('n2')], 'working')
    await step(s, updates, file, [answer('a4', 'The second job finished too.')], 'idle')
    s.stop()
    const shown = updates.flat()
    expect(everything(shown)).not.toContain('task-notification') // not a question of the user
    expect(shown.filter((i) => i.event.kind === 'turn').map((t) => t.event.originalText)).toEqual(['Run the tests in the background'])
  })

  it('restores a background command from history and updates it on its completion notification', async () => {
    const file = path.join(root, 'background-command.jsonl')
    const outputFile = 'C:/Temp/claude/project/instance/tasks/b1.output'
    const post = result('r1', 't1')
    post.message.content[0].content = 'Command running in background with ID: b1. Output is being written to: ' + outputFile + '. You will be notified.'
    fs.writeFileSync(file, jsonl([
      { ...base, type: 'user', uuid: 'u1', message: { content: 'Run the tests' } },
      call('a1', 't1', 'Bash'), { ...post, toolUseResult: { backgroundTaskId: 'b1' } }, answer('a2', 'Started them.')
    ]))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    try {
      expect(s.mapper).toBeInstanceOf(ClaudeHookMapper)
      if (!(s.mapper instanceof ClaudeHookMapper)) return
      expect(s.mapper.activity).toBe('idle')
      expect(s.mapper.backgroundCommands()[0]).toMatchObject({ id: 'b1', status: 'running', command: 'npm test' })
      expect(s.mapper.backgroundFile('b1')).toBe(outputFile)
      await step(s, updates, file, [notification('n1')], 'working')
      expect(s.mapper.backgroundCommands()[0]).toMatchObject({ id: 'b1', status: 'completed' })
    } finally {
      s.stop()
    }
  })

  // Real shape (Claude Code 2.1.325): a command that finishes while Claude is mid-turn is queued and absorbed into
  // that turn. Its notification is written only as a queue-operation record, never as a user record.
  it('ends a background command whose notification was absorbed mid-turn (queue-operation only)', async () => {
    const file = path.join(root, 'background-absorbed.jsonl')
    const notice = (status: string) => `<task-notification>\n<task-id>b2</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>C:/Temp/tasks/b2.output</output-file>\n<status>${status}</status>\n<summary>Background command completed (exit code 0)</summary>\n</task-notification>`
    const queued = (operation: string, status: string) => ({ type: 'queue-operation', operation, timestamp: '2026-11-15T09:18:59.911Z', sessionId: CLAUDE_SESSION, content: notice(status), ...(operation === 'remove' ? { reason: 'absorbed_mid_turn' } : {}) })
    const post = result('r1', 't1')
    fs.writeFileSync(file, jsonl([
      { ...base, type: 'user', uuid: 'u1', message: { content: 'Install the dependencies' } },
      call('a1', 't1', 'Bash'), { ...post, toolUseResult: { backgroundTaskId: 'b2' } }
    ]))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    try {
      if (!(s.mapper instanceof ClaudeHookMapper)) throw new Error('not a Claude mapper')
      const mapper = s.mapper
      expect(mapper.backgroundCommands()[0]).toMatchObject({ id: 'b2', status: 'running' })
      const before = updates.length
      // Live: the panel is told although nothing new appears in the timeline and the activity stays the same.
      fs.appendFileSync(file, jsonl([queued('enqueue', 'completed'), queued('remove', 'completed')]))
      await until(() => updates.length > before && mapper.backgroundCommands()[0].status === 'completed')
      expect(mapper.backgroundFile('b2')).toBe('C:/Temp/tasks/b2.output')
      expect(mapper.activity).toBe('working')
      expect(everything(updates.flat())).not.toContain('task-notification')
    } finally {
      s.stop()
    }
    // Opening the session afterwards (history replay) gives the same result.
    const again = source('claude', CLAUDE_SESSION, file)
    await again.s.start()
    again.s.stop()
    if (!(again.s.mapper instanceof ClaudeHookMapper)) throw new Error('not a Claude mapper')
    expect(again.s.mapper.backgroundCommands()[0]).toMatchObject({ id: 'b2', status: 'completed' })
  })

  it('a question or plan waiting for the user shows as waiting until it is answered', async () => {
    const file = path.join(root, 'ask-user.jsonl')
    fs.writeFileSync(file, jsonl([{ ...base, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: 'Plan the refactor' } }]))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    expect(s.mapper.activity).toBe('working')
    await step(s, updates, file, [call('a1', 'q1', 'AskUserQuestion')], 'waiting-user')
    await step(s, updates, file, [result('r1', 'q1')], 'working')
    await step(s, updates, file, [call('a2', 'p1', 'ExitPlanMode')], 'waiting-user')
    await step(s, updates, file, [result('r2', 'p1'), answer('a3', 'Done.')], 'idle')
    s.stop()
  })
})

describe('log mode: turns that never finish', () => {
  it('an open turn in a file not written for 15 minutes is not shown as "working" (CLI closed mid-turn)', async () => {
    const file = path.join(root, 'stale.jsonl')
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ev({ type: 'task_started', turn_id: 't1' }), done('t1', userMsg('u1', 'long task'))]))
    const old = new Date(Date.now() - 20 * 60_000)
    fs.utimesSync(file, old, old)
    const { s } = source('codex', THREAD, file)
    await s.start()
    s.stop()
    expect(s.mapper.activity).toBe('unknown')
  })

  it('a recently written open turn is still "working"', async () => {
    const file = path.join(root, 'fresh.jsonl')
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ev({ type: 'task_started', turn_id: 't1' }), done('t1', userMsg('u1', 'long task'))]))
    const { s } = source('codex', THREAD, file)
    await s.start()
    s.stop()
    expect(s.mapper.activity).toBe('working')
  })

  it('Claude: an interrupt recorded as a plain string ends the turn and is not a question', async () => {
    const file = path.join(root, 'interrupt-string.jsonl')
    fs.writeFileSync(file, jsonl([
      { ...base, type: 'user', uuid: 'u1', promptId: 'p1', message: { role: 'user', content: 'Explain the code' } },
      { ...base, type: 'user', uuid: 'u2', message: { role: 'user', content: '[Request interrupted by user]' } }
    ]))
    const { s, updates } = source('claude', CLAUDE_SESSION, file)
    await s.start()
    s.stop()
    const turns = updates[0].filter((i) => i.event.kind === 'turn')
    expect(turns.map((t) => t.event.originalText)).toEqual(['Explain the code'])
    expect(turns[0].event.executionState).toBe('cancelled')
  })
})

describe('log discovery', () => {
  const codexHome = path.join(root, 'codex-home')
  const claudeHome = path.join(root, 'claude-home')
  const now = Date.now()
  const d = new Date(now)
  const dayDir = path.join(codexHome, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
  const old = (file: string) => fs.utimesSync(file, new Date(now - 5 * 86_400_000), new Date(now - 5 * 86_400_000))

  fs.mkdirSync(dayDir, { recursive: true })
  fs.writeFileSync(path.join(dayDir, `rollout-a-${THREAD}.jsonl`), jsonl(rollout))
  fs.writeFileSync(path.join(dayDir, 'rollout-sub.jsonl'), jsonl([codexMeta('01a1a163-2310-7000-8000-00000000000f', { source: { subagent: 'review' } }), ...codexTurn('t', 'sub')]))
  const stale = path.join(dayDir, 'rollout-old.jsonl')
  fs.writeFileSync(stale, jsonl([codexMeta('01a1a163-2310-7000-8000-00000000000e'), ...codexTurn('t', 'old')]))
  old(stale)
  const proj = path.join(claudeHome, 'projects', 'C--proj')
  fs.mkdirSync(path.join(proj, CLAUDE_SESSION, 'subagents'), { recursive: true })
  fs.writeFileSync(path.join(proj, `${CLAUDE_SESSION}.jsonl`), jsonl(transcript))
  fs.writeFileSync(path.join(proj, CLAUDE_SESSION, 'subagents', 'agent-1.jsonl'), jsonl(transcript))
  fs.writeFileSync(path.join(proj, '3f0c6a1e-5b7d-4c1a-9e2f-000000000003.jsonl'), jsonl([{ type: 'permission-mode', permissionMode: 'default' }])) // no question yet

  it('finds recent Codex and Claude sessions from any program; skips sub-agents, stale files and sessions without a question', async () => {
    const list = await listLogSessions({ codexHome, claudeHome }, now)
    expect(list.map((e) => [e.agent, e.id, e.cwd, e.preview, e.origin])).toEqual(
      expect.arrayContaining([
        ['codex', THREAD, 'C:\\proj', 'Read validate.js and run node --version', 'Codex Desktop'],
        ['claude', CLAUDE_SESSION, 'C:\\proj', 'Explain the code', 'cli']
      ])
    )
    expect(list).toHaveLength(2)
  })

  it('discovers a rollout when its first complete record appears after listing', async () => {
    const retryHome = path.join(root, 'pending-codex')
    const day = path.join(retryHome, 'sessions', '2026', '12', '01')
    fs.mkdirSync(day, { recursive: true })
    const file = path.join(day, 'rollout-pending.jsonl')
    const homes = { codexHome: retryHome, claudeHome: path.join(root, 'no-claude') }
    fs.writeFileSync(file, '{"type":"session_meta"')
    expect(await listLogSessions(homes)).toEqual([])
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ...codexTurn('t', 'Available now')]))
    expect(await listLogSessions(homes)).toEqual([expect.objectContaining({ id: THREAD, preview: 'Available now' })])
  })

  it('retains an interactive Codex conversation when newer scripted runs fill the automated list', async () => {
    const busyHome = path.join(root, 'automated-codex')
    const day = path.join(busyHome, 'sessions', '2026', '12', '01')
    fs.mkdirSync(day, { recursive: true })
    const file = path.join(day, 'rollout-interactive.jsonl')
    fs.writeFileSync(file, jsonl([codexMeta(THREAD), ...codexTurn('t', 'Interactive task')]))
    const older = new Date(Date.now() - 60_000)
    fs.utimesSync(file, older, older)
    for (let i = 0; i < 40; i++) {
      const id = '01a1a163-2310-7000-8000-' + i.toString(16).padStart(12, 'a')
      fs.writeFileSync(path.join(day, `rollout-auto-${i}.jsonl`), jsonl([codexMeta(id, { originator: 'codex_exec' }), ...codexTurn('t', 'Scripted task')]))
    }
    const manager = new SessionManager(() => {}, new TranslationCoordinator(() => {}), { codexHome: busyHome, claudeHome: path.join(root, 'no-claude') })
    const entries = await manager.listLogSessions()
    expect(entries.some(entry => entry.id === THREAD)).toBe(true)
  })

  it('discovers a resumed Codex conversation in an old day folder and follows its current turn despite a stale mtime', async () => {
    const home = path.join(root, 'resumed-codex')
    const day = path.join(home, 'sessions', '2026', '01', '01')
    fs.mkdirSync(day, { recursive: true })
    const file = path.join(day, `rollout-2026-01-01T09-00-00-${THREAD}.jsonl`)
    const timestamp = new Date().toISOString()
    fs.writeFileSync(file, jsonl([
      ...rollout,
      { timestamp, ordinal: 120, type: 'event_msg', payload: { type: 'task_started', turn_id: 't3' } },
      { timestamp, ordinal: 121, type: 'event_msg', payload: done('t3', userMsg('u3', 'Continue this old conversation')).payload }
    ]))
    old(file)

    const updates: SessionUpdate[] = []
    const coordinator = new TranslationCoordinator(() => {})
    coordinator.configure(undefined, 'off')
    const sm = new SessionManager((u) => updates.push(u), coordinator, { codexHome: home, claudeHome: path.join(root, 'no-claude') })
    try {
      expect((await sm.listLogSessions())[0]).toMatchObject({ id: THREAD, activity: 'working', updatedAt: Date.parse(timestamp) })
      const attached = await sm.attachLog('codex', THREAD)
      expect(attached).toMatchObject({ threadId: THREAD, origin: 'log' })
      await until(() => updates.some((u) => u.session.threadId === THREAD && u.session.link === 'connected' && u.session.activity === 'working' &&
        u.items.some((i) => i.event.originalText === 'Continue this old conversation')))
      fs.appendFileSync(file, jsonl([{ ...ev({ type: 'task_complete', turn_id: 't3' }), timestamp: new Date().toISOString() }]))
      old(file)
      await until(() => updates.some((u) => u.session.link === 'connected' && u.session.activity === 'idle'))
    } finally {
      await sm.dispose()
    }
  })

  it('keeps an observed conversation in the list and attaches it only once for concurrent clicks', async () => {
    const coordinator = new TranslationCoordinator(() => {})
    const manager = new SessionManager(() => {}, coordinator, { codexHome, claudeHome })
    try {
      const [summary, duplicate] = await Promise.all([manager.attachLog('codex', THREAD), manager.attachLog('codex', THREAD)])
      expect(summary).toMatchObject({ threadId: THREAD })
      expect(duplicate).toMatchObject({ id: typeof summary === 'string' ? '' : summary.id })
      expect(manager.list()).toHaveLength(1)
      expect((await manager.listLogSessions()).map((entry) => entry.id)).toEqual(expect.arrayContaining([THREAD, CLAUDE_SESSION]))
      if (typeof summary === 'string') throw new Error(summary)
      expect(await manager.close(summary.id)).toBe(true)
      expect(manager.list()).toHaveLength(0)
    } finally {
      await manager.dispose()
    }
  })

  it('discovers a Windows Claude Desktop transcript in its per-session config directory', async () => {
    const desk = path.join(root, 'local-agent-mode-sessions')
    const project = path.join(desk, 'org', 'space', 'local_test', '.claude', 'projects', 'C--proj')
    fs.mkdirSync(project, { recursive: true })
    fs.writeFileSync(path.join(project, `${CLAUDE_SESSION}.jsonl`), jsonl(transcript))
    const entries = await listLogSessions({ codexHome, claudeHome: path.join(root, 'missing-home'), claudeDesktopRoots: [desk] })
    expect(entries.find((entry) => entry.agent === 'claude')).toMatchObject({ id: CLAUDE_SESSION, origin: '桌面端', preview: 'Explain the code' })
  })
})
