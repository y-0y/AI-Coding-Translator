import { describe, expect, it } from 'vitest'
import { CodexMapper } from '../../src/main/sources/codex/codex-mapper'
import type { TimelineItem, ZhSegment } from '../../src/shared/types'
import { loadFixture } from '../helpers'

const DECLINED_THREAD = '01a1a163-2318-7760-b6ed-fe3ceccc2e96'
const APPROVED_THREAD = '01a1a164-805c-77e1-aff8-a8a1c0990e98'

const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s: ZhSegment) => s.v).join('')
type Msg = { method: string; params?: unknown; id?: number | string }

function replay(name: string, threadId: string, upTo?: (m: Msg) => boolean): CodexMapper {
  const m = new CodexMapper('s', () => 1000)
  m.bind(threadId)
  for (const msg of loadFixture('codex-app-server', name) as unknown as Msg[]) {
    m.handle(msg)
    if (upTo?.(msg)) break
  }
  return m
}

describe('CodexMapper — real session, approval declined in the TUI', () => {
  const m = replay('approval-declined.jsonl', DECLINED_THREAD)
  const items = m.snapshot()
  const commands = items.filter((i) => i.event.toolName === 'commandExecution')

  it('ignores messages from other threads (e.g. the thread_title helper)', () => {
    expect(items.every((i) => i.event.sessionGeneration === 0)).toBe(true)
    expect(items.some((i) => i.event.originalText.includes('thread_title'))).toBe(false)
  })

  it('shows the read as a file read and the version check as a command, both completed', () => {
    const read = commands.find((i) => i.event.kind === 'file-operation')!
    // Codex reports the absolute path in commandActions[].path; it is shown verbatim.
    expect(zh(read)).toBe('已读取 C:\\Users\\dev\\Desktop\\translate\\AI-Coding-Translator\\spikes\\s1-codex\\proj\\validate.js')
    const node = commands.find((i) => i.event.technical?.command === 'node --version')!
    expect(node.event.executionState).toBe('completed')
    expect(zh(node)).toBe('命令已运行结束 node --version（退出码 0）')
    expect(node.event.output).toBe('v24.12.0\r\n')
  })

  it('keeps the denied write as declined, never as completed (I4)', () => {
    const write = commands.find((i) => i.event.technical?.command?.includes('Set-Content'))!
    expect(write.event.executionState).toBe('cancelled')
    expect(zh(write)).toMatch(/^已拒绝：运行命令 Set-Content -LiteralPath /)
    expect(write.event.technical?.command).toContain("'ok' -NoNewline")
  })

  it('marks the turn as interrupted and the agent text as the final answer', () => {
    const turn = items.find((i) => i.event.kind === 'turn')!
    expect(turn.event.executionState).toBe('cancelled')
    expect(zh(turn)).toBe('任务回合被中断')
    expect(turn.event.originalText).toContain('Read validate.js and run the command node --version')
    const final = items.filter((i) => i.event.kind === 'final')
    expect(final).toHaveLength(1)
    expect(final[0].event.originalText).toContain('validate.js')
    expect(final[0].translation.status).toBe('skipped')
  })

  it('does not show hidden reasoning', () => {
    expect(items.some((i) => i.event.toolName === 'reasoning')).toBe(false)
  })

  it('is idle at the end', () => {
    expect(m.activity).toBe('idle')
  })
})

describe('CodexMapper — waiting for approval (stream cut at the server request)', () => {
  it('turns the pending command into waiting-user with the reason as a note', () => {
    const m = replay('approval-declined.jsonl', DECLINED_THREAD, (msg) => msg.method === 'item/commandExecution/requestApproval')
    const waiting = m.snapshot().find((i) => i.event.executionState === 'waiting-user')!
    expect(zh(waiting)).toMatch(/^等待你批准：运行命令 Set-Content .* —— 请回到终端中选择$/)
    const note = (waiting.event.note ?? []).map((s) => s.v).join('')
    expect(note).toContain('终端中的选项以终端显示为准')
    expect(note).toContain('outside the writable workspace')
    expect(m.activity).toBe('waiting-user')
  })

  it('after the user answers in the TUI it shows "decided, awaiting result", not success', () => {
    const m = replay('approval-declined.jsonl', DECLINED_THREAD, (msg) => msg.method === 'serverRequest/resolved')
    const item = m.snapshot().find((i) => i.event.technical?.command?.includes('Set-Content'))!
    expect(item.event.executionState).toBe('running')
    expect(zh(item)).toMatch(/^已在终端中作出选择，等待结果：/)
  })
})

describe('CodexMapper — real session, file edit + approved command that then failed', () => {
  const m = replay('filechange-approved.jsonl', APPROVED_THREAD)
  const items = m.snapshot()

  it('shows the patch as a file modification with the diff as original output', () => {
    const fc = items.find((i) => i.event.toolName === 'fileChange')!
    expect(fc.event.executionState).toBe('completed')
    expect(zh(fc)).toMatch(/^已修改文件 C:\\Users\\dev\\.*\\proj\\validate\.js$/)
    expect(fc.event.output).toContain('@@ -1,3 +1,3 @@')
  })

  it('an approved command that failed is shown as failed with its exit code (approved ≠ succeeded)', () => {
    const approvedThenFailed = items.find((i) => i.event.technical?.command?.includes("Set-Content -LiteralPath 'C:"))!
    expect(approvedThenFailed.event.executionState).toBe('failed')
    expect(zh(approvedThenFailed)).toMatch(/^失败（退出码 1）：运行命令 Set-Content/)
  })

  it('a second approval still pending when the recording ended stays waiting-user', () => {
    const pending = items.find((i) => i.event.technical?.command?.includes('New-Item -ItemType Directory'))!
    expect(pending.event.executionState).toBe('waiting-user')
  })
})

describe('CodexMapper — synthetic edge cases', () => {
  const T = 't1'
  const base = (method: string, params: Record<string, unknown>, id?: number): Msg => ({ method, params: { threadId: T, turnId: 'u1', ...params }, ...(id === undefined ? {} : { id }) })

  it('ignores everything before bind and from other threads', () => {
    const m = new CodexMapper('s')
    expect(m.handle(base('turn/started', { turn: { id: 'u1' } }))).toEqual([])
    m.bind(T)
    expect(m.handle({ method: 'turn/started', params: { threadId: 'other', turn: { id: 'u1' } } })).toEqual([])
  })

  it('accumulates agent message deltas and keeps them when item/started has empty text', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    m.handle(base('item/agentMessage/delta', { itemId: 'a1', delta: 'Hello ' }))
    m.handle(base('item/started', { item: { type: 'agentMessage', id: 'a1', text: '' } }))
    const [msg] = m.handle(base('item/agentMessage/delta', { itemId: 'a1', delta: 'world' })).filter((i) => i.event.kind === 'message')
    expect(msg.event.originalText).toBe('Hello world')
  })

  it('shows a proposed patch as "准备" until it completes', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    const items = m.handle(base('item/started', { item: { type: 'fileChange', id: 'f1', status: 'inProgress', changes: [{ path: 'a.ts', kind: { type: 'update', move_path: null }, diff: '' }] } }))
    const fc = items.find((i) => i.event.toolName === 'fileChange')!
    expect(zh(fc)).toBe('准备修改文件 a.ts')
    expect(fc.event.phase).toBe('requested')
  })

  it('request id 0 is handled (falsy id)', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    m.handle(base('item/started', { item: { type: 'commandExecution', id: 'c1', status: 'inProgress', command: 'rm x', commandActions: [{ type: 'unknown', command: 'rm x' }] } }))
    m.handle(base('item/commandExecution/requestApproval', { itemId: 'c1', reason: 'r' }, 0))
    const [item] = m.handle({ method: 'serverRequest/resolved', params: { threadId: T, requestId: 0 } })
    expect(item.event.executionState).toBe('running')
  })

  it('a turn that ends with an unresolved item marks it unknown, not completed', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    m.handle(base('item/started', { item: { type: 'commandExecution', id: 'c1', status: 'inProgress', command: 'sleep 9', commandActions: [{ type: 'unknown', command: 'sleep 9' }] } }))
    m.handle({ method: 'turn/completed', params: { threadId: T, turn: { id: 'u1', status: 'interrupted' } } })
    const item = m.snapshot().find((i) => i.event.toolName === 'commandExecution')!
    expect(item.event.executionState).toBe('unknown')
    expect(zh(item)).toBe('结果未知：运行命令 sleep 9')
  })

  it('rebinding (/new) starts a new generation', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    const changed = m.bind('t2')
    expect(m.generation).toBe(1)
    expect(changed[0].translation.segments?.[0].v).toContain('/new')
  })

  it('user input requests become question cards', () => {
    const m = new CodexMapper('s')
    m.bind(T)
    const [, q] = m.handle(base('item/tool/requestUserInput', { itemId: 'q1', questions: [{ question: 'Which file?' }] }, 5))
    expect(q.event.kind).toBe('question')
    expect(q.event.originalText).toBe('Which file?')
    expect(zh(q)).toBe('Codex 向你提问 —— 请在终端中回答')
  })
})

describe('CodexMapper — switch divider', () => {
  it('is not a user question: no prompt text, thread id only as a technical field', () => {
    const m = new CodexMapper('s')
    m.bind('t1')
    const [divider] = m.bind('t2')
    expect(divider.event.kind).toBe('turn')
    expect(divider.event.originalText).toBe('')
    expect(divider.event.upstreamId).toBeUndefined()
    expect(divider.event.technical).toEqual({ thread: 't2' })
  })
})
