// Maps Claude Code hook payloads (one app session) to timeline items.
// Pure logic: no I/O, so it can be tested with recorded fixtures.
import type {
  AgentActivity,
  ExecutionState,
  Kind,
  OperationEvent,
  TimelineItem,
  TranslationView,
  ZhSegment
} from '../../shared/types'
import {
  completedText,
  describePermissionSuggestions,
  describeTool,
  failedText,
  requestedText,
  waitingApprovalText,
  type ToolDescription
} from '../translation/templates/claude'

type Payload = Record<string, unknown>

const OUTPUT_LIMIT = 4000
const PENDING_TRANSLATION: TranslationView = { status: 'skipped', reason: '远程翻译尚未启用（M2）' }

const text = (v: string): ZhSegment => ({ t: 'text', v })
const en = (v: string): ZhSegment => ({ t: 'en', v })
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const obj = (v: unknown): Payload => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Payload) : {})

export class ClaudeHookMapper {
  generation = 0
  activity: AgentActivity = 'unknown'
  connected = false
  ended = false
  unknownEventCount = 0

  private seq = 0
  private items = new Map<string, TimelineItem>()
  private toolEvents = new Map<string, string>() // tool_use_id -> event id
  private toolDescriptions = new Map<string, ToolDescription>() // event id -> description
  private messages = new Map<string, { chunks: string[]; eventId: string }>()
  private subagents = new Map<string, string>()
  private claudeSessionId?: string
  private turnEventId?: string
  private turnMessageIds: string[] = []

  constructor(
    private readonly sessionId: string,
    private readonly now: () => number = Date.now
  ) {}

  /** Returns the items created or changed by this payload. */
  handle(raw: unknown): TimelineItem[] {
    const p = obj(raw)
    const name = str(p.hook_event_name)
    if (!name) return []
    const changed: TimelineItem[] = []
    this.bindSession(p, changed)
    this.connected = true

    switch (name) {
      case 'UserPromptSubmit':
        this.onPrompt(p, changed)
        break
      case 'PreToolUse':
        this.onPreTool(p, changed)
        break
      case 'PermissionRequest':
        this.onPermissionRequest(p, changed)
        break
      case 'PermissionDenied':
        this.onPermissionDenied(p, changed)
        break
      case 'PostToolUse':
        this.onPostTool(p, changed, false)
        break
      case 'PostToolUseFailure':
        this.onPostTool(p, changed, true)
        break
      case 'MessageDisplay':
        this.onMessage(p, changed)
        break
      case 'Notification':
        this.onNotification(p, changed)
        break
      case 'SubagentStart':
      case 'SubagentStop':
        this.onSubagent(p, name === 'SubagentStart', changed)
        break
      case 'Stop':
        this.onStop(p, changed, false)
        break
      case 'StopFailure':
        this.onStop(p, changed, true)
        break
      case 'SessionEnd':
        this.ended = true
        this.activity = 'idle'
        changed.push(this.create({ kind: 'turn', executionState: 'completed', originalText: `SessionEnd: ${str(p.reason) ?? ''}`, finalized: true }, t0([text('Claude Code 会话已结束')])))
        break
      case 'SessionStart':
        break
      default:
        this.unknownEventCount++
    }
    return dedupe(changed)
  }

  snapshot(): TimelineItem[] {
    return [...this.items.values()]
  }

  // A different session_id in the same CLI process means a new conversation (e.g. /clear).
  private bindSession(p: Payload, changed: TimelineItem[]): void {
    const sid = str(p.session_id)
    if (!sid) return
    if (this.claudeSessionId && this.claudeSessionId !== sid) {
      this.generation++
      this.toolEvents.clear()
      this.messages.clear()
      this.turnEventId = undefined
      this.turnMessageIds = []
      changed.push(this.create({ kind: 'turn', executionState: 'completed', originalText: `session_id: ${sid}`, finalized: true }, t0([text('检测到新的 Claude 对话（例如执行了 /clear 或 /resume）')])))
    }
    this.claudeSessionId = sid
  }

  private onPrompt(p: Payload, changed: TimelineItem[]): void {
    this.activity = 'working'
    this.turnMessageIds = []
    const item = this.create(
      { kind: 'turn', phase: 'started', executionState: 'running', originalText: str(p.prompt) ?? '', finalized: false },
      t0([text('你提交了新任务')])
    )
    this.turnEventId = item.event.id
    changed.push(item)
  }

  private onPreTool(p: Payload, changed: TimelineItem[]): void {
    this.activity = 'working'
    const toolName = str(p.tool_name) ?? 'unknown'
    const input = obj(p.tool_input)
    const d = describeTool(toolName, input)
    const item = this.create(
      {
        kind: d.kind,
        phase: 'requested',
        executionState: 'running',
        toolName,
        upstreamId: str(p.tool_use_id),
        parentId: this.turnEventId,
        technical: d.technical,
        originalText: renderCall(toolName, input),
        finalized: false
      },
      t0(requestedText(d))
    )
    this.toolDescriptions.set(item.event.id, d)
    if (item.event.upstreamId) this.toolEvents.set(item.event.upstreamId, item.event.id)
    changed.push(item)
  }

  private onPermissionRequest(p: Payload, changed: TimelineItem[]): void {
    this.activity = 'waiting-user'
    const toolName = str(p.tool_name) ?? 'unknown'
    const input = obj(p.tool_input)
    const suggestions = describePermissionSuggestions(p.permission_suggestions)
    const note: ZhSegment[] = [text('终端中的选项以终端显示为准。')]
    if (suggestions.length > 0) {
      note.push(text(' 可能提供的额外选项：'))
      suggestions.forEach((s, i) => note.push(...(i > 0 ? [text('；')] : []), ...s))
    }
    // PermissionRequest carries no tool_use_id: match the latest pending call with identical input.
    const target = this.findPendingTool(toolName, input)
    if (target) {
      const d = this.toolDescriptions.get(target.event.id) ?? describeTool(toolName, input)
      changed.push(this.update(target, { executionState: 'waiting-user', note }, t0(waitingApprovalText(d))))
      return
    }
    const d = describeTool(toolName, input)
    const item = this.create(
      { kind: 'approval', phase: 'requested', executionState: 'waiting-user', toolName, parentId: this.turnEventId, technical: d.technical, originalText: renderCall(toolName, input), note, finalized: false },
      t0(waitingApprovalText(d))
    )
    this.toolDescriptions.set(item.event.id, d)
    changed.push(item)
  }

  private onPermissionDenied(p: Payload, changed: TimelineItem[]): void {
    this.activity = 'working'
    const toolName = str(p.tool_name) ?? 'unknown'
    const input = obj(p.tool_input)
    const byId = str(p.tool_use_id) && this.toolEvents.get(str(p.tool_use_id)!)
    const target = (byId && this.items.get(byId)) || this.findPendingTool(toolName, input, true)
    const d = (target && this.toolDescriptions.get(target.event.id)) || describeTool(toolName, input)
    const segs = t0([text('已拒绝：'), ...d.action])
    const reason = str(p.reason)
    const note = reason ? [text('原因：'), en(reason)] : undefined
    if (target) {
      changed.push(this.update(target, { executionState: 'cancelled', phase: 'completed', note, finalized: true }, segs))
      return
    }
    changed.push(this.create({ kind: d.kind, phase: 'completed', executionState: 'cancelled', toolName, technical: d.technical, originalText: renderCall(toolName, input), note, finalized: true }, segs))
  }

  private onPostTool(p: Payload, changed: TimelineItem[], failed: boolean): void {
    this.activity = 'working'
    const toolName = str(p.tool_name) ?? 'unknown'
    const input = obj(p.tool_input)
    const id = str(p.tool_use_id)
    const existingId = id ? this.toolEvents.get(id) : undefined
    const target = existingId ? this.items.get(existingId) : undefined
    const d = (target && this.toolDescriptions.get(target.event.id)) || describeTool(toolName, input)
    const out = failed ? str(p.error) ?? extractOutput(toolName, p.tool_response) : extractOutput(toolName, p.tool_response)
    const truncated = out !== undefined && out.length > OUTPUT_LIMIT
    const patch: Partial<OperationEvent> = {
      phase: 'completed',
      executionState: failed ? 'failed' : 'completed',
      output: truncated ? out!.slice(0, OUTPUT_LIMIT) : out,
      outputTruncated: truncated,
      note: undefined,
      finalized: true
    }
    if (!failed && obj(p.tool_response).interrupted === true) {
      patch.executionState = 'cancelled'
      patch.note = [text('命令被中断')]
    }
    const segs = t0(failed ? failedText(d) : completedText(d))
    if (target) {
      changed.push(this.update(target, patch, segs))
      return
    }
    const item = this.create(
      { kind: d.kind, toolName, upstreamId: id, parentId: this.turnEventId, technical: d.technical, originalText: renderCall(toolName, input), ...patch, executionState: patch.executionState!, finalized: true },
      segs
    )
    this.toolDescriptions.set(item.event.id, d)
    changed.push(item)
  }

  private onMessage(p: Payload, changed: TimelineItem[]): void {
    const messageId = str(p.message_id) ?? `turn-${str(p.turn_id) ?? 'unknown'}`
    const index = typeof p.index === 'number' && p.index >= 0 ? p.index : 0
    const delta = typeof p.delta === 'string' ? p.delta : ''
    let entry = this.messages.get(messageId)
    if (!entry) {
      const item = this.create(
        { kind: 'message', executionState: 'running', upstreamId: messageId, parentId: this.turnEventId, originalText: '', finalized: false },
        PENDING_TRANSLATION
      )
      entry = { chunks: [], eventId: item.event.id }
      this.messages.set(messageId, entry)
      this.turnMessageIds.push(item.event.id)
    }
    entry.chunks[index] = delta
    const item = this.items.get(entry.eventId)!
    const final = p.final === true
    changed.push(this.update(item, { originalText: entry.chunks.join(''), finalized: final, executionState: final ? 'completed' : 'running' }, PENDING_TRANSLATION))
  }

  private onNotification(p: Payload, changed: TimelineItem[]): void {
    const type = str(p.notification_type)
    const message = str(p.message) ?? ''
    if (type === 'idle_prompt') {
      this.activity = 'idle'
      return
    }
    if (type === 'permission_prompt') {
      this.activity = 'waiting-user'
      const hasWaiting = [...this.items.values()].some((i) => i.event.executionState === 'waiting-user')
      if (hasWaiting) return
      changed.push(this.create({ kind: 'approval', executionState: 'waiting-user', parentId: this.turnEventId, originalText: message, finalized: false }, t0([text('Claude 正在等待你的权限确认 —— 请回到终端中选择')])))
      return
    }
    if (type === 'agent_needs_input' || type === 'elicitation_dialog' || type === 'elicitation_url_dialog') {
      this.activity = 'waiting-user'
      changed.push(this.create({ kind: 'question', executionState: 'waiting-user', parentId: this.turnEventId, originalText: message, finalized: false }, t0([text('等待你在终端中输入或选择')])))
      return
    }
    changed.push(this.create({ kind: 'unknown', executionState: 'unknown', parentId: this.turnEventId, originalText: message, technical: type ? { notification_type: type } : undefined, finalized: true }, t0([text('通知')])))
  }

  private onSubagent(p: Payload, start: boolean, changed: TimelineItem[]): void {
    const agentId = str(p.agent_id)
    const agentType = str(p.agent_type)
    const technical = agentType ? { agent_type: agentType } : undefined
    const existingId = agentId ? this.subagents.get(agentId) : undefined
    const existing = existingId ? this.items.get(existingId) : undefined
    if (!start && existing) {
      changed.push(this.update(existing, { executionState: 'completed', phase: 'completed', finalized: true }, t0([text('子 Agent 已结束')])))
      return
    }
    const item = this.create(
      { kind: 'tool', phase: start ? 'started' : 'completed', executionState: start ? 'running' : 'completed', parentId: this.turnEventId, technical, originalText: `${start ? 'SubagentStart' : 'SubagentStop'} ${agentType ?? ''}`.trim(), finalized: !start },
      t0([text(start ? '子 Agent 开始运行' : '子 Agent 已结束')])
    )
    if (start && agentId) this.subagents.set(agentId, item.event.id)
    changed.push(item)
  }

  private onStop(p: Payload, changed: TimelineItem[], failure: boolean): void {
    this.activity = 'idle'
    // Calls that never got a result: we do not know whether they were denied, interrupted or skipped.
    for (const item of this.items.values()) {
      const s = item.event.executionState
      if ((s === 'waiting-user' || s === 'running') && item.event.phase === 'requested') {
        const d = this.toolDescriptions.get(item.event.id)
        const segs = d ? t0([text('结果未知：'), ...d.action]) : item.translation
        changed.push(this.update(item, { executionState: 'unknown', note: [text('本回合已结束，但未收到该操作的执行结果（可能被拒绝、中断或跳过）')], finalized: true }, segs))
      }
    }
    for (const id of this.turnMessageIds) {
      const m = this.items.get(id)!
      if (!m.event.finalized) changed.push(this.update(m, { finalized: true, executionState: 'completed' }, m.translation))
    }
    if (failure) {
      const err = str(p.error) ?? str(p.error_details) ?? JSON.stringify(stripCommon(p))
      changed.push(this.create({ kind: 'error', executionState: 'failed', parentId: this.turnEventId, originalText: err, finalized: true }, t0([text('本回合因错误结束')])))
    } else if (this.turnMessageIds.length === 0) {
      const last = str(p.last_assistant_message)
      if (last) {
        const item = this.create({ kind: 'final', executionState: 'completed', parentId: this.turnEventId, originalText: last, finalized: true }, PENDING_TRANSLATION)
        this.turnMessageIds.push(item.event.id)
        changed.push(item)
      }
    } else {
      const lastId = this.turnMessageIds[this.turnMessageIds.length - 1]
      const lastItem = this.items.get(lastId)!
      if (lastItem.event.kind !== 'final') changed.push(this.update(lastItem, { kind: 'final' }, lastItem.translation))
    }
    if (this.turnEventId) {
      const turn = this.items.get(this.turnEventId)
      if (turn) changed.push(this.update(turn, { phase: 'completed', executionState: failure ? 'failed' : 'completed', finalized: true }, t0([text(failure ? '任务回合以错误结束' : '你提交的任务回合已结束')])))
    }
    this.turnEventId = undefined
  }

  private findPendingTool(toolName: string, input: Payload, includeWaiting = false): TimelineItem | undefined {
    const call = renderCall(toolName, input)
    const all = [...this.items.values()]
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i].event
      const pending = e.executionState === 'running' || (includeWaiting && e.executionState === 'waiting-user')
      if (e.toolName === toolName && e.phase === 'requested' && pending && e.originalText === call) return all[i]
    }
    return undefined
  }

  private create(
    fields: Partial<OperationEvent> & { kind: Kind; executionState: ExecutionState; originalText: string; finalized: boolean },
    translation: TranslationView
  ): TimelineItem {
    const seq = this.seq++
    const event: OperationEvent = {
      id: `${this.sessionId}:${seq}`,
      sessionId: this.sessionId,
      sessionGeneration: this.generation,
      agent: 'claude',
      source: 'claude-hook',
      evidence: 'structured',
      sequence: seq,
      revision: 0,
      observedAt: this.now(),
      ...fields
    }
    const item = { event, translation }
    this.items.set(event.id, item)
    return item
  }

  private update(item: TimelineItem, patch: Partial<OperationEvent>, translation: TranslationView): TimelineItem {
    const next: TimelineItem = {
      event: { ...item.event, ...patch, revision: item.event.revision + 1, observedAt: this.now() },
      translation
    }
    this.items.set(next.event.id, next)
    return next
  }
}

function t0(segments: ZhSegment[]): TranslationView {
  return { tier: 'T0', status: 'success', segments }
}

/** Compact rendering of the original structured call, e.g. `Read {"file_path":"a.ts"}`. */
function renderCall(toolName: string, input: Payload): string {
  return `${toolName} ${JSON.stringify(input)}`
}

function extractOutput(toolName: string, response: unknown): string | undefined {
  if (typeof response === 'string') return response
  const r = obj(response)
  if (toolName === 'Bash' || toolName === 'PowerShell') {
    const out = typeof r.stdout === 'string' ? r.stdout : ''
    const err = typeof r.stderr === 'string' && r.stderr.length > 0 ? `\n[stderr]\n${r.stderr}` : ''
    return out + err || undefined
  }
  // File contents and other large structured results are not copied into the timeline.
  return undefined
}

const COMMON_FIELDS = new Set(['session_id', 'transcript_path', 'cwd', 'hook_event_name', 'prompt_id', 'permission_mode', 'effort'])
function stripCommon(p: Payload): Payload {
  return Object.fromEntries(Object.entries(p).filter(([k]) => !COMMON_FIELDS.has(k)))
}

function dedupe(items: TimelineItem[]): TimelineItem[] {
  const byId = new Map<string, TimelineItem>()
  for (const i of items) byId.set(i.event.id, i)
  return [...byId.values()]
}
