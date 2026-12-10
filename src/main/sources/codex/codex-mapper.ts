// Maps Codex App Server messages for ONE bound thread to timeline items.
// Pure logic: no I/O, tested with recorded (sanitized) daemon traffic.
import type {
  AgentActivity,
  ExecutionState,
  Kind,
  OperationEvent,
  PromptImage,
  Source,
  TimelineItem,
  TranslationView,
  ZhSegment
} from '../../../shared/types'
import {
  commandApprovalNote,
  completedText,
  decidedText,
  declinedText,
  describeItem,
  failedText,
  fileChangeApprovalNote,
  HIDDEN_ITEM_TYPES,
  requestedText,
  runningText,
  unknownResultText,
  waitingApprovalText,
  type ItemDescription
} from '../../translation/templates/codex'
import { codexRequestText } from './request-text'

type Obj = Record<string, unknown>

const OUTPUT_LIMIT = 4000
const PENDING_TRANSLATION: TranslationView = { status: 'skipped', reason: '远程翻译尚未启用（M2）' }

const text = (v: string): ZhSegment => ({ t: 'text', v })
const en = (v: string): ZhSegment => ({ t: 'en', v })
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const t0 = (segments: ZhSegment[]): TranslationView => ({ tier: 'T0', status: 'success', segments })

const STATUS: Record<string, ExecutionState> = {
  inProgress: 'running',
  completed: 'completed',
  failed: 'failed',
  declined: 'cancelled'
}

export class CodexMapper {
  threadId?: string
  generation = 0
  activity: AgentActivity = 'unknown'
  unknownCount = 0

  /** While true, created items are history (before the user started observing): translated on demand. */
  markHistory = false

  private seq = 0
  private items = new Map<string, TimelineItem>()
  private itemEvents = new Map<string, string>() // codex item id -> event id
  private descriptions = new Map<string, ItemDescription>() // event id -> description
  private turnEvents = new Map<string, string>() // turn id -> event id
  private messageText = new Map<string, string>() // agentMessage item id -> text
  private outputs = new Map<string, string>() // commandExecution item id -> output
  private requests = new Map<string, string>() // server request id -> event id

  constructor(
    private readonly sessionId: string,
    private readonly now: () => number = Date.now,
    /** Where the events come from: log mode reuses this mapper with converted log records. */
    private readonly source: Source = 'codex-app-server'
  ) {}

  /** Bind (or rebind after /new) to a thread. Rebinding starts a new generation. */
  bind(threadId: string): TimelineItem[] {
    if (this.threadId === threadId) return []
    const changed: TimelineItem[] = []
    if (this.threadId) {
      this.generation++
      this.itemEvents.clear()
      this.turnEvents.clear()
      this.messageText.clear()
      this.outputs.clear()
      this.requests.clear()
      changed.push(this.create({ kind: 'turn', executionState: 'completed', originalText: '', technical: { thread: threadId }, finalized: true }, t0([text('已切换到另一个 Codex 会话（例如执行了 /new 或 /resume）')])))
    }
    this.threadId = threadId
    this.activity = 'unknown'
    return changed
  }

  handle(msg: { method: string; params?: unknown; id?: number | string }): TimelineItem[] {
    const p = obj(msg.params)
    if (!this.threadId || p.threadId !== this.threadId) return []
    const changed: TimelineItem[] = []
    const turnId = str(p.turnId)

    if (msg.id !== undefined) {
      this.onServerRequest(msg.method, String(msg.id), p, changed)
      return dedupe(changed)
    }
    switch (msg.method) {
      case 'turn/started':
        this.activity = 'working'
        this.ensureTurn(str(obj(p.turn).id), changed)
        break
      case 'item/started':
        this.onItem(obj(p.item), turnId, false, changed)
        break
      case 'item/completed':
        this.onItem(obj(p.item), turnId, true, changed)
        break
      case 'item/agentMessage/delta':
        this.onAgentDelta(str(p.itemId), typeof p.delta === 'string' ? p.delta : '', turnId, changed)
        break
      case 'item/commandExecution/outputDelta':
        this.onOutputDelta(str(p.itemId), typeof p.delta === 'string' ? p.delta : '', changed)
        break
      case 'serverRequest/resolved':
        this.onResolved(String(p.requestId), changed)
        break
      case 'thread/status/changed':
        this.onStatus(obj(p.status))
        break
      case 'turn/completed':
        this.onTurnCompleted(obj(p.turn), changed)
        break
      case 'error':
        changed.push(this.create({ kind: 'error', executionState: 'failed', originalText: JSON.stringify(p.error ?? p), finalized: true }, t0([text('Codex 报告了错误')])))
        break
      default:
        break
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
   * Add items missed before subscription; live items and activity always take precedence.
   * Turns that started before `historyBeforeSec` (when the user began observing) are history.
   */
  hydrateTurns(turns: Obj[], historyBeforeSec?: number): TimelineItem[] {
    const changed: TimelineItem[] = []
    const activity = this.activity
    for (const turn of turns) {
      const turnId = str(turn.id)
      if (!turnId) continue
      this.markHistory = historyBeforeSec !== undefined && typeof turn.startedAt === 'number' && turn.startedAt < historyBeforeSec
      const knownTurn = this.turnEvents.has(turnId)
      this.ensureTurn(turnId, changed)
      const items = Array.isArray(turn.items) ? turn.items.map(obj) : []
      for (const item of items) {
        const id = str(item.id)
        if (id && this.itemEvents.has(id)) continue
        const completed = typeof item.status === 'string' ? item.status !== 'inProgress' : turn.status !== 'inProgress'
        this.onItem(item, turnId, completed, changed)
      }
      if (!knownTurn && turn.status !== 'inProgress') this.onTurnCompleted(turn, changed)
    }
    this.markHistory = false
    this.activity = activity
    return dedupe(changed)
  }

  private ensureTurn(turnId: string | undefined, changed: TimelineItem[]): string | undefined {
    if (!turnId) return undefined
    const existing = this.turnEvents.get(turnId)
    if (existing) return existing
    const item = this.create({ kind: 'turn', phase: 'started', executionState: 'running', upstreamId: turnId, originalText: '', finalized: false }, t0([text('Codex 开始处理任务')]))
    this.turnEvents.set(turnId, item.event.id)
    changed.push(item)
    return item.event.id
  }

  private onItem(item: Obj, turnId: string | undefined, completed: boolean, changed: TimelineItem[]): void {
    const type = str(item.type) ?? 'unknown'
    const id = str(item.id)
    if (!id || HIDDEN_ITEM_TYPES.has(type)) return
    const parentId = this.ensureTurn(turnId, changed)
    if (type === 'userMessage') return this.onUserMessage(item, parentId, changed)
    if (type === 'agentMessage') return this.onAgentMessage(id, str(item.text), parentId, completed, changed)

    this.activity = 'working'
    const d = describeItem(item)
    const status = str(item.status)
    let state: ExecutionState = completed ? STATUS[status ?? 'completed'] ?? 'completed' : 'running'
    if (completed && item.success === false) state = 'failed'
    const exitCode = typeof item.exitCode === 'number' ? item.exitCode : null

    let segs: ZhSegment[]
    let phase: OperationEvent['phase']
    if (!completed) {
      // A proposed patch is not applied yet: "准备". A started command is running: "正在".
      segs = type === 'fileChange' ? requestedText(d) : runningText(d)
      phase = type === 'fileChange' ? 'requested' : 'started'
    } else {
      phase = 'completed'
      segs = state === 'failed' ? failedText(d, exitCode) : state === 'cancelled' ? declinedText(d) : completedText(d, exitCode)
    }

    const output = this.outputFor(type, id, item)
    const patch: Partial<OperationEvent> = {
      kind: d.kind,
      phase,
      executionState: state,
      technical: exitCode != null ? { ...d.technical, exitCode: String(exitCode) } : d.technical,
      output: output?.text,
      outputTruncated: output?.truncated,
      finalized: completed
    }
    const existing = this.itemEvents.get(id)
    const target = existing ? this.items.get(existing) : undefined
    if (target) {
      // Keep the approval note while waiting; clear it once the item finished.
      if (completed) patch.note = state === 'cancelled' ? [text('你在终端中拒绝或取消了此操作')] : undefined
      if (!completed && target.event.executionState === 'waiting-user') return
      changed.push(this.update(target, patch, t0(segs)))
      this.descriptions.set(target.event.id, d)
      return
    }
    const created = this.create(
      { ...patch, kind: d.kind, executionState: state, upstreamId: id, parentId, toolName: type, originalText: renderOriginal(type, item), finalized: completed },
      t0(segs)
    )
    this.itemEvents.set(id, created.event.id)
    this.descriptions.set(created.event.id, d)
    changed.push(created)
  }

  private onUserMessage(item: Obj, parentId: string | undefined, changed: TimelineItem[]): void {
    this.activity = 'working'
    const content = Array.isArray(item.content) ? item.content.map(obj) : []
    const prompt = codexRequestText(content.filter((c) => c.type === 'text').map((c) => String(c.text ?? '')).join('\n'))
    // Pictures are shown as images, not "[localImage]": a local file (loaded on demand) or an inline data: URL.
    // Remote URLs are never fetched.
    const images = content.flatMap((c): PromptImage[] =>
      c.type === 'localImage' && str(c.path) ? [{ path: String(c.path) }] : c.type === 'image' && str(c.url)?.startsWith('data:image/') ? [{ src: String(c.url) }] : []
    )
    const turn = parentId ? this.items.get(parentId) : undefined
    if (!turn || (!prompt && images.length === 0)) return
    if (turn.event.originalText !== prompt || (images.length > 0 && !turn.event.images)) {
      changed.push(this.update(turn, { originalText: prompt, ...(images.length ? { images } : {}) }, t0([text('你提交了新任务')])))
    }
  }

  private onAgentMessage(id: string, full: string | undefined, parentId: string | undefined, completed: boolean, changed: TimelineItem[]): void {
    const text_ = full ?? this.messageText.get(id) ?? ''
    if (full !== undefined) this.messageText.set(id, full)
    const existing = this.itemEvents.get(id)
    const target = existing ? this.items.get(existing) : undefined
    const patch = { originalText: text_, finalized: completed, executionState: (completed ? 'completed' : 'running') as ExecutionState }
    if (target) {
      // An empty started-text must not wipe text already received through deltas.
      if (!completed && !full) return
      changed.push(this.update(target, patch, PENDING_TRANSLATION))
      return
    }
    const created = this.create({ kind: 'message', upstreamId: id, parentId, ...patch }, PENDING_TRANSLATION)
    this.itemEvents.set(id, created.event.id)
    changed.push(created)
  }

  private onAgentDelta(itemId: string | undefined, delta: string, turnId: string | undefined, changed: TimelineItem[]): void {
    if (!itemId) return
    const next = (this.messageText.get(itemId) ?? '') + delta
    this.messageText.set(itemId, next)
    const existing = this.itemEvents.get(itemId)
    const target = existing ? this.items.get(existing) : undefined
    if (target) {
      changed.push(this.update(target, { originalText: next }, PENDING_TRANSLATION))
      return
    }
    const parentId = this.ensureTurn(turnId, changed)
    const created = this.create({ kind: 'message', executionState: 'running', upstreamId: itemId, parentId, originalText: next, finalized: false }, PENDING_TRANSLATION)
    this.itemEvents.set(itemId, created.event.id)
    changed.push(created)
  }

  private onOutputDelta(itemId: string | undefined, delta: string, changed: TimelineItem[]): void {
    if (!itemId) return
    const next = (this.outputs.get(itemId) ?? '') + delta
    this.outputs.set(itemId, next)
    const existing = this.itemEvents.get(itemId)
    const target = existing ? this.items.get(existing) : undefined
    if (!target || target.event.finalized) return
    const truncated = next.length > OUTPUT_LIMIT
    changed.push(this.update(target, { output: truncated ? next.slice(0, OUTPUT_LIMIT) : next, outputTruncated: truncated }, target.translation))
  }

  private onServerRequest(method: string, requestId: string, p: Obj, changed: TimelineItem[]): void {
    const itemId = str(p.itemId)
    const parentId = this.ensureTurn(str(p.turnId), changed)
    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      this.activity = 'waiting-user'
      const isCommand = method === 'item/commandExecution/requestApproval'
      const note = isCommand ? commandApprovalNote(p) : fileChangeApprovalNote(p)
      const existing = itemId ? this.itemEvents.get(itemId) : undefined
      let target = existing ? this.items.get(existing) : undefined
      if (!target) {
        const synthetic = isCommand ? { type: 'commandExecution', command: p.command, cwd: p.cwd, commandActions: p.commandActions } : { type: 'fileChange', changes: [] }
        const d = describeItem(synthetic)
        target = this.create({ kind: d.kind, executionState: 'running', upstreamId: itemId, parentId, toolName: String(synthetic.type), technical: d.technical, originalText: renderOriginal(String(synthetic.type), synthetic), finalized: false }, t0(requestedText(d)))
        this.descriptions.set(target.event.id, d)
        if (itemId) this.itemEvents.set(itemId, target.event.id)
      }
      const d = this.descriptions.get(target.event.id)!
      const updated = this.update(target, { executionState: 'waiting-user', note }, t0(waitingApprovalText(d)))
      this.requests.set(requestId, updated.event.id)
      changed.push(updated)
      return
    }
    if (method === 'item/permissions/requestApproval' || method === 'applyPatchApproval' || method === 'execCommandApproval') {
      this.activity = 'waiting-user'
      const reason = str(p.reason)
      const item = this.create(
        { kind: 'approval', executionState: 'waiting-user', parentId, toolName: method, originalText: JSON.stringify(p.permissions ?? p), note: reason ? [text('理由：'), en(reason)] : undefined, finalized: false },
        t0([text('等待你批准：Codex 请求额外权限 —— 请回到终端中选择')])
      )
      this.requests.set(requestId, item.event.id)
      changed.push(item)
      return
    }
    if (method === 'item/tool/requestUserInput' || method === 'mcpServer/elicitation/request') {
      this.activity = 'waiting-user'
      const questions = Array.isArray(p.questions) ? p.questions.map((q) => str(obj(q).question) ?? JSON.stringify(q)) : []
      const item = this.create(
        { kind: 'question', executionState: 'waiting-user', parentId, toolName: method, originalText: questions.join('\n') || JSON.stringify(p), finalized: false },
        t0([text(method === 'mcpServer/elicitation/request' ? 'MCP 服务请求你输入 —— 请在终端中操作' : 'Codex 向你提问 —— 请在终端中回答')])
      )
      this.requests.set(requestId, item.event.id)
      changed.push(item)
      return
    }
    this.unknownCount++
  }

  private onResolved(requestId: string, changed: TimelineItem[]): void {
    const eventId = this.requests.get(requestId)
    this.requests.delete(requestId)
    const target = eventId ? this.items.get(eventId) : undefined
    if (!target || target.event.executionState !== 'waiting-user') return
    this.activity = 'working'
    const d = this.descriptions.get(target.event.id)
    const segs = d ? t0(decidedText(d)) : t0([text('已在终端中作出选择')])
    const done = target.event.kind === 'approval' || target.event.kind === 'question'
    changed.push(this.update(target, { executionState: done ? 'completed' : 'running', note: undefined, finalized: done }, segs))
  }

  private onStatus(status: Obj): void {
    const flags = Array.isArray(status.activeFlags) ? status.activeFlags : []
    if (status.type === 'idle') this.activity = 'idle'
    else if (status.type === 'active') this.activity = flags.length > 0 ? 'waiting-user' : 'working'
  }

  private onTurnCompleted(turn: Obj, changed: TimelineItem[]): void {
    this.activity = 'idle'
    const turnId = str(turn.id)
    const turnEventId = turnId ? this.turnEvents.get(turnId) : undefined
    const inTurn = [...this.items.values()].filter((i) => i.event.parentId === turnEventId && i.event.id !== turnEventId)
    for (const item of inTurn) {
      const s = item.event.executionState
      if (s !== 'running' && s !== 'waiting-user') continue
      if (item.event.kind === 'message') {
        changed.push(this.update(item, { executionState: 'completed', finalized: true }, item.translation))
        continue
      }
      const d = this.descriptions.get(item.event.id)
      changed.push(this.update(item, { executionState: 'unknown', note: [text('本回合已结束，但未收到该操作的执行结果')], finalized: true }, d ? t0(unknownResultText(d)) : item.translation))
    }
    const messages = inTurn.filter((i) => i.event.kind === 'message' || i.event.kind === 'final')
    const last = messages.length ? this.items.get(messages[messages.length - 1].event.id)! : undefined
    if (last && last.event.kind !== 'final') changed.push(this.update(last, { kind: 'final' }, last.translation))

    const status = str(turn.status)
    const error = obj(turn.error)
    if (str(error.message)) changed.push(this.create({ kind: 'error', executionState: 'failed', parentId: turnEventId, originalText: String(error.message), finalized: true }, t0([text('本回合出现错误')])))
    const turnItem = turnEventId ? this.items.get(turnEventId) : undefined
    if (turnItem) {
      const label = status === 'interrupted' ? '任务回合被中断' : status === 'failed' ? '任务回合失败' : '任务回合已结束'
      const state: ExecutionState = status === 'interrupted' ? 'cancelled' : status === 'failed' ? 'failed' : 'completed'
      changed.push(this.update(turnItem, { phase: 'completed', executionState: state, finalized: true }, t0([text(label)])))
    }
  }

  private outputFor(type: string, id: string, item: Obj): { text: string; truncated: boolean } | undefined {
    let out: string | undefined
    if (type === 'commandExecution') out = str(item.aggregatedOutput) ?? this.outputs.get(id)
    else if (type === 'fileChange') {
      const diffs = (Array.isArray(item.changes) ? item.changes.map(obj) : []).map((c) => `--- ${String(c.path ?? '')}\n${String(c.diff ?? '')}`)
      out = diffs.length ? diffs.join('\n') : undefined
    } else if (type === 'plan') out = str(item.text)
    if (out === undefined) return undefined
    return { text: out.length > OUTPUT_LIMIT ? out.slice(0, OUTPUT_LIMIT) : out, truncated: out.length > OUTPUT_LIMIT }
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
      agent: 'codex',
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

/** Compact original rendering; file diffs and outputs are kept in `output`, not here. */
function renderOriginal(type: string, item: Obj): string {
  if (type === 'commandExecution') return String(item.command ?? '')
  if (type === 'fileChange') return (Array.isArray(item.changes) ? item.changes.map(obj) : []).map((c) => `${JSON.stringify(c.kind)} ${String(c.path ?? '')}`).join('\n')
  const { id: _id, ...rest } = item
  return `${type} ${JSON.stringify(rest)}`
}

function dedupe(items: TimelineItem[]): TimelineItem[] {
  const byId = new Map<string, TimelineItem>()
  for (const i of items) byId.set(i.event.id, i)
  return [...byId.values()]
}
