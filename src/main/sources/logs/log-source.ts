// "Log mode": observe a Codex or Claude Code session started by ANY program, read-only, by following
// the session file the CLI writes itself. Same surface the session manager uses for the other observers.
// It never writes anything and never controls the session; sending is not possible in this mode.
import fs from 'node:fs/promises'
import type { SessionSummary, TimelineItem } from '../../../shared/types'
import { ClaudeHookMapper } from '../claude/claude-mapper'
import { CodexMapper } from '../codex/codex-mapper'
import { rolloutToNotifications } from './codex-rollout'
import { TranscriptConverter, type TranscriptAction } from './claude-transcript'
import { STALE_MS } from './log-activity'
import { JsonlTail } from './jsonl-tail'
import type { JsonlAgent } from './log-discovery'

/** History shown when observation starts: the last turns only (a long session can have thousands of records). */
export const HISTORY_TURNS = 20
/** Turns added each time the user asks for earlier history. */
export const EARLIER_TURNS = 20

const isTurn = (item: TimelineItem): boolean => item.event.kind === 'turn' && !!item.event.upstreamId

export interface LogTarget {
  agent: Exclude<JsonlAgent, 'pi'>
  /** Codex thread id / Claude session id. */
  id: string
  file: string
  updatedAt?: number
}

export class LogSource {
  readonly agent: JsonlAgent
  /** joining: reading the history; connected: following the file; disconnected: the file could not be read. */
  link: SessionSummary['link'] = 'joining'
  historyError?: string
  readonly threadId: string
  readonly mapper: CodexMapper | ClaudeHookMapper
  private readonly tail: JsonlTail
  private readonly claude = new TranscriptConverter()
  private stopped = false
  private history = true
  private lastWrite = Date.now()
  private staleTimer?: NodeJS.Timeout
  /** Mapped from the file but not shown yet: the turns before the window. Kept so "load earlier" needs no re-read. */
  private pending: TimelineItem[] = []
  /** Time of the record being mapped: items carry when it happened, not when the file was read. */
  private recordTime?: number

  constructor(
    sessionId: string,
    private readonly target: LogTarget,
    private readonly onUpdate: (items: TimelineItem[]) => void
  ) {
    this.agent = target.agent
    this.threadId = target.id
    if (target.agent === 'codex') {
      const m = new CodexMapper(sessionId, this.clock, 'codex-session-log')
      m.bind(target.id)
      this.mapper = m
    } else {
      this.mapper = new ClaudeHookMapper(sessionId, this.clock, 'claude-transcript')
    }
    this.tail = new JsonlTail((lines) => this.onLines(lines))
  }

  async start(): Promise<void> {
    try {
      await this.tail.follow(this.target.file, true)
      this.link = 'connected'
    } catch (err) {
      this.link = 'disconnected'
      this.historyError = `无法读取会话记录：${(err as Error).message}`
    }
    this.history = false
    if (this.stopped) return
    const st = await fs.stat(this.target.file).catch(() => null)
    this.lastWrite = Math.max(st?.mtimeMs ?? 0, this.target.updatedAt ?? 0)
    this.checkStale()
    // The whole file is mapped in order (ids and sequences stay stable); only the last turns are shown.
    const all = this.mapper.snapshot()
    const starts = all.flatMap((item, index) => (isTurn(item) ? [index] : []))
    const from = starts.length > HISTORY_TURNS ? starts[starts.length - HISTORY_TURNS] : 0
    this.pending = all.slice(0, from)
    this.onUpdate(this.visible())
    this.staleTimer = setInterval(() => {
      if (this.checkStale()) this.onUpdate([])
    }, 60_000)
  }

  /** Turns mapped from the file that the timeline does not show yet. */
  get earlierTurns(): number {
    return this.pending.filter(isTurn).length
  }

  /** What the timeline shows: everything mapped, minus the turns still waiting for "load earlier". */
  visible(): TimelineItem[] {
    const hidden = new Set(this.pending.map((item) => item.event.id))
    return this.mapper.snapshot().filter((item) => !hidden.has(item.event.id))
  }

  /** Shows the next `turns` older turns and returns their items (already mapped, in order). */
  loadEarlier(turns: number): TimelineItem[] {
    const starts = this.pending.flatMap((item, index) => (isTurn(item) ? [index] : []))
    if (!starts.length) return []
    const from = starts[Math.max(0, starts.length - turns)]
    const items = this.pending.slice(from).map((item) => this.mapper.get(item.event.id) ?? item)
    this.pending = this.pending.slice(0, from)
    if (items.length) this.onUpdate(items)
    return items
  }

  stop(): void {
    this.stopped = true
    this.tail.stop()
    clearInterval(this.staleTimer)
  }

  /** True if the activity was changed (an open turn without writes for STALE_MS is no longer "working"). */
  private checkStale(): boolean {
    if (this.mapper.activity !== 'working' || Date.now() - this.lastWrite < STALE_MS) return false
    this.mapper.activity = 'unknown'
    return true
  }

  private onLines(lines: string[]): void {
    if (this.stopped) return
    this.lastWrite = Date.now()
    const activity = this.mapper.activity
    const background = this.mapper instanceof ClaudeHookMapper ? this.mapper.backgroundCommands() : []
    this.mapper.markHistory = this.history // the first read is what happened before observing
    const items = this.mapper instanceof CodexMapper ? this.applyCodex(this.mapper, lines) : this.applyClaude(this.mapper, lines)
    this.mapper.markHistory = false
    // History is emitted once, by start(), as the mapper snapshot. A change of activity alone is reported
    // too: the sidebar shows it although nothing new appears in the timeline.
    const backgroundChanged = this.mapper instanceof ClaudeHookMapper && this.mapper.backgroundCommands().some((command, i) => command !== background[i])
    if (!this.history && (items.length > 0 || this.mapper.activity !== activity || backgroundChanged)) this.onUpdate(dedupe(items))
  }

  private readonly clock = (): number => this.recordTime ?? Date.now()

  /** Maps each converted entry at the time of its record. */
  private mapTimed<T>(entries: Array<{ at?: number; x: T }>, map: (x: T) => TimelineItem[]): TimelineItem[] {
    const out = entries.flatMap((e) => {
      this.recordTime = e.at
      return map(e.x)
    })
    this.recordTime = undefined
    return out
  }

  private applyCodex(m: CodexMapper, lines: string[]): TimelineItem[] {
    const all = lines.flatMap((l) => rolloutToNotifications(l, this.threadId).map((x) => ({ at: recordTime(l), x })))
    return this.mapTimed(all, (n) => m.handle(n))
  }

  private applyClaude(m: ClaudeHookMapper, lines: string[]): TimelineItem[] {
    // Convert everything (tool calls must be known to pair their results), then map the actions in order.
    const all = lines.flatMap((l) => this.claude.convert(l).map((x) => ({ at: recordTime(l), x })))
    return this.mapTimed(all, (a) => applyClaudeAction(m, a))
  }
}

/** Both CLIs write an ISO `timestamp` on every record. */
function recordTime(line: string): number | undefined {
  try {
    const t = Date.parse(String((JSON.parse(line) as { timestamp?: unknown }).timestamp))
    return Number.isFinite(t) ? t : undefined
  } catch {
    return undefined
  }
}

function applyClaudeAction(m: ClaudeHookMapper, a: TranscriptAction): TimelineItem[] {
  switch (a.type) {
    case 'hook': return m.handle(a.payload)
    case 'rejected': return m.rejectTool(a.toolUseId)
    case 'interrupted': return m.interrupt()
    case 'resumed':
      if (a.completion) m.finishBackground(a.completion.id, a.completion.status, a.completion.outputFile)
      return m.resume()
    case 'waiting': return m.awaitUser()
    case 'background-ended':
      m.finishBackground(a.completion.id, a.completion.status, a.completion.outputFile)
      return []
  }
}

function dedupe(items: TimelineItem[]): TimelineItem[] {
  const byId = new Map<string, TimelineItem>()
  for (const i of items) byId.set(i.event.id, i)
  return [...byId.values()]
}
