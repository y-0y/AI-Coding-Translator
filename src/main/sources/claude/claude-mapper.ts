// Maps Claude Code hook payloads (one app session) to timeline items.
// Pure logic: no I/O, so it can be tested with recorded fixtures.
import type {
  AgentActivity,
  BackgroundCommand,
  BackgroundCommandStatus,
  ExecutionState,
  Kind,
  OperationEvent,
  Source,
  TimelineItem,
  TranslationView,
  ZhSegment
} from '../../../shared/types'
import {
  completedText,
  describePermissionSuggestions,
  describeTool,
  failedText,
  requestedText,
  waitingApprovalText,
  type ToolDescription
} from '../../translation/templates/claude'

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

  /** While true, created items are history (before the user started observing): translated on demand. */
  markHistory = false

  private seq = 0
  private items = new Map<string, TimelineItem>()
  private toolEvents = new Map<string, string>() // tool_use_id -> event id
  private toolDescriptions = new Map<string, ToolDescription>() // event id -> description
  private messages = new Map<string, { chunks: string[]; eventId: string }>()
  private subagents = new Map<string, string>()
  private background = new Map<string, BackgroundCommand>()
  private backgroundFiles = new Map<string, string>()
  private claudeSessionId?: string
  private turnEventId?: string
  private turnMessageIds: string[] = []

  constructor(
    private readonly sessionId: string,
    private readonly now: () => number = Date.now,
    /** Where the events come from: log mode reuses this mapper with converted log records. */
    private readonly source: Source = 'claude-hook'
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
        for (const command of this.background.values()) if (command.status === 'running') this.finishBackground(command.id, 'unknown')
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

  get(eventId: string): TimelineItem | undefined {
    return this.items.get(eventId)
  }

  /**
   * Transcript signal: the user denied this tool in the TUI. Claude Code sends no hook for that
   * (verified interactively), so without this the card would wait for approval forever.
   */
  rejectTool(toolUseId: string): TimelineItem[] {
    const id = this.toolEvents.get(toolUseId)
    const item = id ? this.items.get(id) : undefined
    if (!item || item.event.finalized) return []
    this.activity = 'working'
    const d = this.toolDescriptions.get(item.event.id)
    return [this.update(item, { executionState: 'cancelled', phase: 'completed', note: [text('你在终端中拒绝了此操作')], finalized: true }, d ? t0([text('已拒绝：'), ...d.action]) : item.translation)]
  }

  /** Transcript signal (log mode): Claude carries on by itself after a background task finished. Nothing new to show. */
  resume(): TimelineItem[] {
    this.activity = 'working'
    return []
  }

  /** Transcript signal (log mode): a question / plan tool waits for the user's answer; its result sets "working" again. */
  awaitUser(): TimelineItem[] {
    this.activity = 'waiting-user'
    return []
  }

  /** Transcript signal: the turn was interrupted (Esc, or "No" on a prompt). No Stop hook follows. */
  interrupt(): TimelineItem[] {
    if (!this.turnEventId) return []
    const changed: TimelineItem[] = []
    this.closeTurn('interrupted', changed)
    return dedupe(changed)
  }

  /** Transcript: pictures of the question `promptId` (hooks carry only the text with "[Image #1]" markers). */
  attachImages(promptId: string, images: Array<{ src: string }>): TimelineItem[] {
    const turn = [...this.items.values()].find((i) => i.event.kind === 'turn' && i.event.upstreamId === promptId)
    if (!turn || turn.event.images?.length || images.length === 0) return []
    return [this.update(turn, { images }, turn.translation)]
  }

  /** Claude's own session id (changes on /clear, /resume). */
  get claudeSession(): string | undefined {
    return this.claudeSessionId
  }

  backgroundCommands(): BackgroundCommand[] {
    return [...this.background.values()]
  }

  backgroundFile(id: string): string | undefined {
    return this.backgroundFiles.get(id)
  }

  rememberBackgroundFile(id: string, resultText: string): void {
    if (this.backgroundFiles.has(id)) return
    const suffix = id + '.output'
    const marker = 'Output is being written to: '
    const start = resultText.lastIndexOf(marker)
    if (start === -1) return
    const output = resultText.slice(start + marker.length).split(/\r?\n/, 1)[0]
    const end = output.indexOf(suffix)
    if (end !== -1) this.backgroundFiles.set(id, output.slice(0, end + suffix.length).trim())
  }

  finishBackground(id: string, status: Exclude<BackgroundCommandStatus, 'running'>, outputFile?: string): boolean {
    const command = this.background.get(id)
    if (!command || command.status !== 'running') return false
    this.background.set(id, { ...command, status, endedAt: this.now() })
    if (outputFile) this.backgroundFiles.set(id, outputFile)
    return true
  }

  // A different session_id in the same CLI process means a new conversation (e.g. /clear).
  private bindSession(p: Payload, changed: TimelineItem[]): void {
    const sid = str(p.session_id)
    if (!sid) return
    if (this.claudeSessionId && this.claudeSessionId !== sid) {
      this.generation++
      this.toolEvents.clear()
      this.background.clear()
      this.backgroundFiles.clear()
      this.messages.clear()
      this.turnEventId = undefined
      this.turnMessageIds = []
      changed.push(this.create({ kind: 'turn', executionState: 'completed', originalText: '', technical: { session: sid }, finalized: true }, t0([text('检测到新的 Claude 对话（例如执行了 /clear 或 /resume）')])))
    }
    this.claudeSessionId = sid
  }

  private onPrompt(p: Payload, changed: TimelineItem[]): void {
    if (this.turnEventId) this.closeTurn('unknown', changed) // previous turn ended without Stop
    this.activity = 'working'
    this.turnMessageIds = []
    const item = this.create(
      // upstreamId marks a real user turn (rendered as the question bubble; dividers have none).
      { kind: 'turn', phase: 'started', executionState: 'running', upstreamId: str(p.prompt_id) ?? `prompt-${this.seq}`, originalText: str(p.prompt) ?? '', images: promptImages(p.images), finalized: false },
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
    const response = obj(p.tool_response)
    const taskId = str(response.backgroundTaskId)
    const command = str(input.command)
    const background = !failed && (toolName === 'Bash' || toolName === 'PowerShell') && taskId && /^[a-z0-9]{1,64}$/i.test(taskId) && command
    if (background && !this.background.has(taskId)) {
      this.background.set(taskId, { id: taskId, command, title: str(input.description) ?? command, cwd: str(response.backgroundCwdHint) ?? str(p.cwd), startedAt: this.now(), status: 'running' })
    }
    if (background && !this.backgroundFiles.has(taskId)) {
      this.rememberBackgroundFile(taskId, str(p.background_result_text) ?? str(response.stdout) ?? '')
    }
    // A command Claude stops itself gets no <task-notification>: only the TaskStop (formerly KillShell) result
    // says it ended. "No task found" means it is already gone, without saying how it ended.
    const stopped = toolName === 'TaskStop' || toolName === 'KillShell' ? str(input.task_id) ?? str(input.shell_id) : undefined
    if (stopped && !failed) this.finishBackground(stopped, 'cancelled')
    if (stopped && failed && /No task found/i.test(str(p.error) ?? '')) this.finishBackground(stopped, 'unknown')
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
    const segs = t0(background ? [text('已转入后台：'), ...d.action] : failed ? failedText(d) : completedText(d))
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
    // The same progress line may reach us twice (transcript, and possibly a hook): shown once.
    if (!entry && p.progress === true && this.turnMessageIds.some((id) => this.items.get(id)?.event.originalText === delta)) return
    if (!entry) {
      const item = this.create(
        { kind: 'message', executionState: 'running', upstreamId: messageId, parentId: this.turnEventId, originalText: '', finalized: false, ...(p.progress === true ? { progress: true } : {}) },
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
    // A stop without its start: Claude Code's own background helper (seen after every turn in the
    // interactive TUI, agent_type ""), not something the session ran. Not shown.
    if (!start) return
    const item = this.create(
      { kind: 'tool', phase: start ? 'started' : 'completed', executionState: start ? 'running' : 'completed', parentId: this.turnEventId, technical, originalText: `${start ? 'SubagentStart' : 'SubagentStop'} ${agentType ?? ''}`.trim(), finalized: !start },
      t0([text(start ? '子 Agent 开始运行' : '子 Agent 已结束')])
    )
    if (start && agentId) this.subagents.set(agentId, item.event.id)
    changed.push(item)
  }

  /** End the current turn without a Stop hook: interrupted (transcript said so) or unknown (inferred). */
  private closeTurn(how: 'interrupted' | 'unknown', changed: TimelineItem[]): void {
    this.activity = 'idle'
    this.resolvePending(changed)
    const turn = this.turnEventId ? this.items.get(this.turnEventId) : undefined
    if (turn) {
      const label = how === 'interrupted' ? '任务回合被中断' : '上一回合未正常结束（可能被中断）'
      changed.push(this.update(turn, { phase: 'completed', executionState: how === 'interrupted' ? 'cancelled' : 'unknown', finalized: true }, t0([text(label)])))
    }
    this.turnEventId = undefined
  }

  /** Calls that never got a result: we do not know whether they were denied, interrupted or skipped. */
  private resolvePending(changed: TimelineItem[]): void {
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
  }

  private onStop(p: Payload, changed: TimelineItem[], failure: boolean): void {
    this.activity = 'idle'
    this.resolvePending(changed)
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
      source: this.source,
      evidence: 'structured',
      sequence: seq,
      revision: 0,
      observedAt: this.now(),
      ...(this.markHistory ? { history: true } : {}),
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

/** Pictures of a question (only transcript-converted payloads carry them; inline data: URLs only). */
function promptImages(v: unknown): Array<{ src: string }> | undefined {
  const list = (Array.isArray(v) ? v : []).filter((x): x is { src: string } => typeof obj(x).src === 'string' && String(obj(x).src).startsWith('data:image/'))
  return list.length ? list : undefined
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
