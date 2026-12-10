import { describe, expect, it } from 'vitest'
import { ClaudeHookMapper } from '../../src/main/sources/claude/claude-mapper'

it('tracks a background Bash command independently of the conversation turn', () => {
  const mapper = new ClaudeHookMapper('test', () => 1234)
  mapper.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'sid', prompt: 'Run tests' })
  mapper.handle({ hook_event_name: 'PostToolUse', session_id: 'sid', tool_name: 'Bash', tool_use_id: 'tool-1', cwd: 'C:/test',
    tool_input: { command: 'npm test', description: 'Run tests', run_in_background: true },
    tool_response: { backgroundTaskId: 'b12345678', stdout: '', stderr: '' } })
  mapper.handle({ hook_event_name: 'Stop', session_id: 'sid' })
  expect(mapper.activity).toBe('idle')
  expect(mapper.backgroundCommands()).toEqual([
    { id: 'b12345678', command: 'npm test', title: 'Run tests', cwd: 'C:/test', startedAt: 1234, status: 'running' }
  ])
  mapper.finishBackground('b12345678', 'completed')
  expect(mapper.backgroundCommands()[0]).toMatchObject({ status: 'completed', endedAt: 1234 })
})

// Claude Code writes no <task-notification> for a command it stops itself: only the TaskStop result says so
// (shapes from real Claude Code 2.1.322–2.1.325 transcripts).
it('ends a background command when Claude stops it, or when TaskStop finds it already gone', () => {
  const mapper = new ClaudeHookMapper('test', () => 1234)
  const start = (taskId: string, tool: string) => mapper.handle({ hook_event_name: 'PostToolUse', session_id: 'sid', tool_name: 'Bash', tool_use_id: tool,
    tool_input: { command: 'npm install', run_in_background: true }, tool_response: { backgroundTaskId: taskId, stdout: '', stderr: '' } })
  start('bstopped1', 'tool-1')
  start('bgone0001', 'tool-2')
  start('bother001', 'tool-3')
  mapper.handle({ hook_event_name: 'PostToolUse', session_id: 'sid', tool_name: 'TaskStop', tool_use_id: 'tool-4', tool_input: { task_id: 'bstopped1' },
    tool_response: { message: 'Successfully stopped task: bstopped1 (npm install)', task_id: 'bstopped1', task_type: 'local_bash', command: 'npm install' } })
  mapper.handle({ hook_event_name: 'PostToolUseFailure', session_id: 'sid', tool_name: 'TaskStop', tool_use_id: 'tool-5', tool_input: { task_id: 'bgone0001' },
    error: 'Error: No task found with ID: bgone0001' })
  // Any other failure says nothing about the command: it keeps running.
  mapper.handle({ hook_event_name: 'PostToolUseFailure', session_id: 'sid', tool_name: 'TaskStop', tool_use_id: 'tool-6', tool_input: { task_id: 'bother001' },
    error: 'Error: something else went wrong' })
  expect(Object.fromEntries(mapper.backgroundCommands().map((c) => [c.id, c.status]))).toEqual({ bstopped1: 'cancelled', bgone0001: 'unknown', bother001: 'running' })
})
import type { TimelineItem, ZhSegment } from '../../src/shared/types'
import { loadFixture } from '../helpers'

const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s: ZhSegment) => s.v).join('')

function replay(name: string): { mapper: ClaudeHookMapper; items: TimelineItem[] } {
  const mapper = new ClaudeHookMapper('s1', () => 1000)
  for (const p of loadFixture('claude-hooks', name)) mapper.handle(p)
  return { mapper, items: mapper.snapshot() }
}

describe('ClaudeHookMapper — real recorded session (Read + Bash)', () => {
  const { mapper, items } = replay('read-bash-session.jsonl')

  it('merges PreToolUse/PostToolUse into one card per tool call', () => {
    const tools = items.filter((i) => i.event.toolName)
    expect(tools.map((i) => i.event.toolName)).toEqual(['Read', 'Bash'])
    expect(tools.every((i) => i.event.executionState === 'completed' && i.event.phase === 'completed')).toBe(true)
  })

  it('keeps technical content byte-identical (I3)', () => {
    const read = items.find((i) => i.event.toolName === 'Read')!
    expect(read.event.technical?.path).toBe('C:\\Users\\dev\\Desktop\\translate\\AI-Coding-Translator\\spikes\\s0\\workdir\\hello.txt')
    expect(zh(read)).toContain(read.event.technical!.path)
    const bash = items.find((i) => i.event.toolName === 'Bash')!
    expect(bash.event.technical?.command).toBe('node --version')
    expect(bash.event.output).toBe('v24.12.0')
  })

  it('uses past tense only after the tool completed', () => {
    const read = items.find((i) => i.event.toolName === 'Read')!
    expect(zh(read)).toMatch(/^已读取/)
  })

  it('creates a final answer card from Stop when no MessageDisplay was received', () => {
    const final = items.find((i) => i.event.kind === 'final')!
    expect(final.event.originalText).toContain('first line: hello spike')
    expect(final.translation.status).toBe('skipped')
  })

  it('closes the turn and the session', () => {
    const turn = items.find((i) => i.event.kind === 'turn' && i.event.phase)!
    expect(turn.event.executionState).toBe('completed')
    expect(mapper.ended).toBe(true)
    expect(mapper.activity).toBe('idle')
  })
})

describe('ClaudeHookMapper — permission request (real recorded session)', () => {
  it('turns the pending Write card into waiting-user on PermissionRequest', () => {
    const mapper = new ClaudeHookMapper('s2', () => 1000)
    const payloads = loadFixture('claude-hooks', 'permission-session.jsonl')
    const permIdx = payloads.findIndex((p) => p.hook_event_name === 'PermissionRequest')
    payloads.slice(0, permIdx + 1).forEach((p) => mapper.handle(p))
    const write = mapper.snapshot().find((i) => i.event.toolName === 'Write')!
    expect(write.event.executionState).toBe('waiting-user')
    expect(zh(write)).toMatch(/^等待你批准：写入文件 .*out\.txt —— 请回到终端中选择$/)
    expect(write.event.note?.map((s) => s.v).join('')).toContain('自动接受文件修改')
    expect(mapper.activity).toBe('waiting-user')
    // PreToolUse + PermissionRequest are merged into a single card.
    expect(mapper.snapshot().filter((i) => i.event.toolName === 'Write')).toHaveLength(1)
  })

  it('never shows an unanswered approval as allowed: Stop marks it unknown', () => {
    const { items } = replay('permission-session.jsonl')
    const write = items.find((i) => i.event.toolName === 'Write')!
    expect(write.event.executionState).toBe('unknown')
    expect(zh(write)).toMatch(/^结果未知：写入文件 .*out\.txt$/)
    expect(write.event.note?.map((s) => s.v).join('')).toContain('未收到该操作的执行结果')
  })

  it('uses MessageDisplay text as the final answer', () => {
    const { items } = replay('permission-session.jsonl')
    const finals = items.filter((i) => i.event.kind === 'final')
    expect(finals).toHaveLength(1)
    expect(finals[0].event.originalText).toContain('out.txt')
    expect(finals[0].event.finalized).toBe(true)
  })
})

describe('ClaudeHookMapper — synthetic edge cases', () => {
  const base = { session_id: 'a', hook_event_name: '' }

  it('ignores payloads without hook_event_name and counts unknown events', () => {
    const m = new ClaudeHookMapper('s3')
    expect(m.handle(null)).toEqual([])
    expect(m.handle({ foo: 1 })).toEqual([])
    expect(m.handle({ ...base, hook_event_name: 'FutureEvent' })).toEqual([])
    expect(m.unknownEventCount).toBe(1)
  })

  it('marks failed tools as failed, never completed', () => {
    const m = new ClaudeHookMapper('s4')
    m.handle({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm test' } })
    const [item] = m.handle({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm test' }, error: 'Exit code 1\n2 failing' })
    expect(item.event.executionState).toBe('failed')
    expect(item.event.output).toContain('2 failing')
    expect(zh(item)).toMatch(/^失败：运行命令 npm test/)
  })

  it('marks denied permission as cancelled, with paths kept verbatim', () => {
    const m = new ClaudeHookMapper('s5')
    const input = { file_path: 'C:\\a b\\中文\\x.ts', content: 'x' }
    m.handle({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_use_id: 't2', tool_input: input })
    m.handle({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: input })
    const [item] = m.handle({ ...base, hook_event_name: 'PermissionDenied', tool_name: 'Write', tool_use_id: 't2', tool_input: input })
    expect(item.event.executionState).toBe('cancelled')
    expect(zh(item)).toBe('已拒绝：写入文件 C:\\a b\\中文\\x.ts')
  })

  it('accumulates streamed MessageDisplay deltas in index order and bumps revision', () => {
    const m = new ClaudeHookMapper('s6')
    m.handle({ ...base, hook_event_name: 'MessageDisplay', message_id: 'm1', index: 1, delta: 'world', final: false })
    const [item] = m.handle({ ...base, hook_event_name: 'MessageDisplay', message_id: 'm1', index: 0, delta: 'hello ', final: true })
    expect(item.event.originalText).toBe('hello world')
    expect(item.event.revision).toBe(2)
    expect(item.event.finalized).toBe(true)
  })

  it('starts a new generation when the Claude session_id changes (e.g. /clear)', () => {
    const m = new ClaudeHookMapper('s7')
    m.handle({ session_id: 'a', hook_event_name: 'UserPromptSubmit', prompt: 'x' })
    const changed = m.handle({ session_id: 'b', hook_event_name: 'UserPromptSubmit', prompt: 'y' })
    expect(m.generation).toBe(1)
    expect(changed.find((i) => i.event.originalText === 'y')?.event.sessionGeneration).toBe(1)
  })

  it('does not duplicate an approval card from Notification after PermissionRequest', () => {
    const m = new ClaudeHookMapper('s8')
    m.handle({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } })
    const n = m.handle({ ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' })
    expect(n).toEqual([])
  })
})
