import fs from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import type { AgentActivity, ExecutionState, OperationEvent, SessionSummary, TimelineItem } from '../../../shared/types'
import { STALE_MS } from './log-activity'
import type { JsonlLogEntry } from './log-discovery'
import { HISTORY_TURNS } from './log-source'
import { parsePiRecord, piActivity, piPromptImages, piText, savedPiBranch, type PiRecord } from './pi-format'

type Visible = Pick<OperationEvent, 'kind' | 'originalText' | 'executionState'> &
  Pick<Partial<OperationEvent>, 'upstreamId' | 'toolName' | 'technical' | 'images'>

/** A record the user typed: the boundary of a turn. */
const isQuestion = (record: PiRecord): boolean => record.type === 'message' && record.message?.role === 'user'

export class PiSource {
  link: SessionSummary['link'] = 'joining'
  historyError?: string
  private items = new Map<string, TimelineItem>()
  private initialIds = new Set<string>()
  private stamp?: string
  private timer?: ReturnType<typeof setTimeout>
  private stopped = false
  private revision = 0
  /** Turns shown from the end of the saved branch; grows when the user asks for earlier history. */
  private historyTurns = HISTORY_TURNS
  private earlier = 0
  /** Set when the window grew: the file is unchanged, but the items have to be built again. */
  private rebuild = false
  readonly mapper = {
    generation: 0,
    activity: 'unknown' as AgentActivity,
    snapshot: (): TimelineItem[] => [...this.items.values()],
    get: (id: string): TimelineItem | undefined => this.items.get(id)
  }

  constructor(
    private readonly sessionId: string,
    private readonly entry: JsonlLogEntry,
    private readonly onUpdate: (items: TimelineItem[], removedIds?: string[]) => void
  ) {}

  async start(): Promise<void> {
    await this.refresh()
    if (!this.stopped) this.timer = setTimeout(() => void this.start(), 400)
  }

  /** Turns of the saved branch that the timeline does not show yet. */
  get earlierTurns(): number {
    return this.earlier
  }

  /** What the timeline shows: the source already builds only the window. */
  visible(): TimelineItem[] {
    return this.mapper.snapshot()
  }

  /** Shows `turns` more turns from the start of the saved branch. */
  async loadEarlier(turns: number): Promise<void> {
    this.historyTurns += turns
    this.rebuild = true
    await this.refresh()
  }

  private async refresh(): Promise<void> {
    const previousLink = this.link
    const previousActivity = this.mapper.activity
    const changes: TimelineItem[] = []
    let removed: string[] = []
    try {
      const stat = await fs.stat(this.entry.file)
      const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
      if (stamp !== this.stamp || this.rebuild) {
        this.rebuild = false
        const content = await fs.readFile(this.entry.file, 'utf8')
        if (this.stopped) return
        const records = content.split('\n').flatMap((line) => {
          const record = parsePiRecord(line)
          return record && record.type !== 'session' ? [record] : []
        })
        if (this.stamp === undefined) this.initialIds = new Set(records.flatMap((record) => record.id ? [record.id] : []))
        const branch = savedPiBranch(records)
        let start = branch.length
        let turns = 0
        let activity: AgentActivity = 'unknown'
        while (start > 0 && turns < this.historyTurns) {
          const record = branch[--start]
          if (activity === 'unknown') activity = piActivity(record)
          if (isQuestion(record)) turns++
        }
        this.earlier = branch.slice(0, start).filter(isQuestion).length
        const items = this.buildItems(branch.slice(start))
        removed = [...this.items.keys()].filter((id) => !items.has(id))
        for (const [id, item] of items) if (item !== this.items.get(id)) changes.push(item)
        this.items = items
        this.mapper.activity = activity
        this.stamp = stamp
      }
      if (this.stopped) return
      if (this.mapper.activity === 'working' && Date.now() - stat.mtimeMs >= STALE_MS) this.mapper.activity = 'unknown'
      this.link = 'connected'
      this.historyError = undefined
    } catch {
      if (this.stopped) return
      this.link = 'disconnected'
      this.historyError = '暂时无法读取 Pi 的本地会话记录'
      this.mapper.activity = 'unknown'
      this.stamp = undefined
    }
    if (changes.length || removed.length || previousLink !== this.link || previousActivity !== this.mapper.activity) this.onUpdate(changes, removed)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private buildItems(branch: PiRecord[]): Map<string, TimelineItem> {
    const events: OperationEvent[] = []
    const tools = new Map<string, OperationEvent>()
    let turn: OperationEvent | undefined
    for (const record of branch) {
      const m = record.message
      if (record.type !== 'message' || !record.id || !m) continue
      const key = encodeURIComponent(record.id)
      const add = (suffix: string, visible: Visible): OperationEvent => {
        const event: OperationEvent = {
          ...visible, id: `${this.sessionId}:${key}:${suffix}`, sessionId: this.sessionId, sessionGeneration: 0,
          agent: 'pi', source: 'pi-session-log', evidence: 'structured',
          sequence: events.length, revision: 0, observedAt: Date.parse(record.timestamp ?? '') || this.entry.updatedAt,
          finalized: visible.toolName === undefined, history: this.initialIds.has(record.id!)
        }
        events.push(event)
        return event
      }
      if (m.role === 'user') {
        const text = piText(m.content)
        const images = piPromptImages(m.content)
        if (text.trim() || images.length) {
          turn = add('turn', { kind: 'turn', upstreamId: key, originalText: text, executionState: 'running', images: images.length ? images : undefined })
        }
      } else if (m.role === 'assistant') {
        const end = m.stopReason && m.stopReason !== 'toolUse'
        const state: ExecutionState = m.stopReason === 'error' ? 'failed' : m.stopReason === 'aborted' ? 'cancelled' : 'completed'
        const text = piText(m.content)
        if (text.trim()) add('answer', { kind: end ? 'final' : 'message', originalText: text, executionState: state })
        if (end && turn) turn.executionState = state
        if (!Array.isArray(m.content)) continue
        for (const [index, block] of m.content.entries()) {
          if (block.type !== 'toolCall' || typeof block.id !== 'string' || typeof block.name !== 'string') continue
          const command = block.name === 'bash' ? block.arguments?.command : undefined
          const step = typeof command === 'string' && command.trim()
            ? { kind: 'command' as const, technical: { command } }
            : { kind: 'tool' as const }
          tools.set(block.id, add(`tool-${index}`, { ...step, originalText: block.name, toolName: block.name, executionState: 'running' }))
        }
      } else if (m.role === 'toolResult' && m.toolCallId) {
        const tool = tools.get(m.toolCallId)
        if (tool) {
          tool.executionState = m.isError ? 'failed' : 'completed'
          tool.finalized = true
        }
      }
    }
    const revision = ++this.revision
    return new Map(events.map((event) => {
      const old = this.items.get(event.id)
      if (old && isDeepStrictEqual(old.event, { ...event, revision: old.event.revision })) return [event.id, old]
      return [event.id, { event: { ...event, revision }, translation: { status: 'not-needed' } }]
    }))
  }
}
