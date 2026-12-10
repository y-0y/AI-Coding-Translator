import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { AgentActivity, SessionSummary, TimelineItem } from '../../../shared/types'
import { STALE_MS } from '../logs/log-activity'
import { visibleSteps, type StepRow } from './antigravity-steps'
import { readSqliteSnapshot, SnapshotChanged } from './sqlite-snapshot'
import { HISTORY_TURNS } from '../logs/log-source'

const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const RUNNING = new Set(['CASCADE_RUN_STATUS_BUSY', 'CASCADE_RUN_STATUS_RUNNING', 'CASCADE_RUN_STATUS_CANCELING'])
const TOP_LEVEL = 'COALESCE(nesting_depth, 0) = 0 AND COALESCE(parent_conversation_id, \'\') = \'\' AND COALESCE(killed, 0) = 0'
const POLL_MS = 750

interface ActivityRow {
  status: string
  last_modified_time: string
}

interface SummaryRow extends ActivityRow {
  conversation_id: string
  title: string | null
  preview: string | null
  workspace_uris: string | null
}

export interface AntigravityEntry {
  agent: 'antigravity'
  id: string
  file: string
  summaries: string
  cwd: string
  preview: string
  name?: string
  origin: string
  activity: AgentActivity
  updatedAt: number
}

const timestamp = (value: string): number => Date.parse(value.replace(' ', 'T')) || 0

function activity(row: ActivityRow | undefined, now = Date.now()): AgentActivity {
  if (!row) return 'unknown'
  if (row.status === 'CASCADE_RUN_STATUS_IDLE') return 'idle'
  return RUNNING.has(row.status) && now - timestamp(row.last_modified_time) < STALE_MS ? 'working' : 'unknown'
}

function workspace(uris: string | null): string {
  if (!uris) return ''
  try {
    const paths: unknown = JSON.parse(uris)
    const first = Array.isArray(paths) ? paths[0] : undefined
    return typeof first === 'string' && first.startsWith('file:') ? fileURLToPath(first) : ''
  } catch {
    return ''
  }
}

async function entriesIn(home: string, since: number, now: number): Promise<AntigravityEntry[]> {
  const summaries = path.join(home, 'conversation_summaries.db')
  const folder = path.join(home, 'conversations')
  const origin = path.basename(home) === 'antigravity-cli' ? 'CLI' : path.basename(home) === 'antigravity-ide' ? 'IDE' : '桌面端'
  const files = await fs.readdir(folder).catch(() => [] as string[])
  if (!files.length) return []
  const dbFiles = new Set(files.filter((file) => file.endsWith('.db')))
  if (!dbFiles.size) return []
  let rows: SummaryRow[]
  try {
    const result = await readSqliteSnapshot(summaries, (db) => db.prepare(
      `SELECT conversation_id, title, preview, workspace_uris, status, last_modified_time
       FROM conversation_summaries WHERE ${TOP_LEVEL} AND app_data_dir = ?`
    ).all(path.basename(home)) as unknown as SummaryRow[])
    rows = result.value ?? []
  } catch {
    // Older or temporarily unavailable summary stores cannot be interpreted by this adapter.
    return []
  }
  return rows.flatMap((row) => {
    const id = row.conversation_id
    const name = `${id}.db`
    const updatedAt = timestamp(row.last_modified_time)
    if (updatedAt < since || !SESSION_ID.test(id) || !dbFiles.has(name)) return []
    return [{
      agent: 'antigravity', id, file: path.join(folder, name), summaries, origin,
      name: row.title?.trim() || undefined, preview: row.preview ?? '', cwd: workspace(row.workspace_uris),
      activity: activity(row, now), updatedAt
    }]
  })
}

export async function listAntigravityEntries(homes: string[], since: number, now = Date.now()): Promise<AntigravityEntry[]> {
  return (await Promise.all(homes.map((home) => entriesIn(home, since, now)))).flat()
}

const STEPS = `
  SELECT idx, step_type, status, metadata,
         CASE WHEN step_type IN (14, 15)
                OR (step_type = 132 AND instr(metadata, CAST('run_command' AS BLOB)) > 0)
              THEN step_payload END AS step_payload
  FROM steps
  WHERE step_format = 0
    AND step_type NOT IN (17, 23, 90, 98, 101)
    AND idx >= ?
  ORDER BY idx
`

/** First step of the last `turns` prompts (step_type 14), and how many prompts come before it. */
const WINDOW = `
  SELECT (SELECT min(idx) FROM (SELECT idx FROM steps WHERE step_type = 14 ORDER BY idx DESC LIMIT ?)) AS start,
         (SELECT count(*) FROM steps WHERE step_format = 0 AND step_type = 14) AS prompts
`

export class AntigravitySource {
  readonly agent = 'antigravity'
  readonly threadId: string
  link: SessionSummary['link'] = 'joining'
  historyError?: string
  private stopped = false
  private refreshPending?: Promise<void>
  private timer?: ReturnType<typeof setInterval>
  private snapshotKey?: string
  private items = new Map<string, TimelineItem>()
  private revision = 0
  /** Prompts shown from the end of the conversation; grows when the user asks for earlier history. */
  private historyTurns = HISTORY_TURNS
  private earlier = 0
  private rebuild = false
  readonly mapper = {
    generation: 0,
    activity: 'unknown' as AgentActivity,
    snapshot: (): TimelineItem[] => [...this.items.values()],
    get: (id: string): TimelineItem | undefined => this.items.get(id)
  }

  constructor(
    private readonly sessionId: string,
    private readonly entry: AntigravityEntry,
    private readonly onUpdate: (items: TimelineItem[], removedIds?: string[]) => void
  ) {
    this.threadId = entry.id
  }

  async start(): Promise<void> {
    this.refreshPending = this.refresh()
    await this.refreshPending
    if (!this.stopped) this.timer = setTimeout(() => void this.start(), POLL_MS)
  }

  /** Prompts of the conversation that the timeline does not show yet. */
  get earlierTurns(): number {
    return this.earlier
  }

  /** What the timeline shows: the source already builds only the window. */
  visible(): TimelineItem[] {
    return this.mapper.snapshot()
  }

  /** Shows `turns` more prompts from the start of the conversation. */
  async loadEarlier(turns: number): Promise<void> {
    this.historyTurns += turns
    this.rebuild = true
    this.refreshPending = this.refresh()
    await this.refreshPending
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    await this.refreshPending
  }

  private async refresh(): Promise<void> {
    const previousLink = this.link
    const previousActivity = this.mapper.activity
    const changes: TimelineItem[] = []
    let removedIds: string[] = []
    try {
      const summary = await readSqliteSnapshot(this.entry.summaries, (db) => db.prepare(
        'SELECT status, last_modified_time FROM conversation_summaries WHERE conversation_id = ?'
      ).get(this.entry.id) as ActivityRow | undefined)
      if (this.stopped) return
      const snapshot = await readSqliteSnapshot(this.entry.file, (db) => {
        const window = db.prepare(WINDOW).get(this.historyTurns) as { start: number | null; prompts: number }
        const start = window.start ?? 0
        return { rows: db.prepare(STEPS).all(start) as unknown as StepRow[], earlier: Math.max(0, window.prompts - this.historyTurns) }
      }, this.rebuild ? undefined : this.snapshotKey)
      if (this.stopped) return
      if (snapshot.value) {
        this.rebuild = false
        const rows = snapshot.value.rows
        this.earlier = snapshot.value.earlier
        const items = new Map<string, TimelineItem>()
        for (const [sequence, [key, visible]] of visibleSteps(rows).entries()) {
          const id = `${this.sessionId}:${key}`
          const old = this.items.get(id)
          const history = this.snapshotKey === undefined || (old?.event.history === true &&
            old.event.originalText === visible.originalText && (old.event.finalized || !visible.finalized))
          const event = {
            ...visible, id, sequence, sessionId: this.sessionId, sessionGeneration: 0,
            agent: this.agent, source: 'antigravity-session-db', evidence: 'structured-unversioned',
            observedAt: old?.event.observedAt ?? Date.now(),
            history
          } as const
          const changed = !old || Object.entries(event).some(([field, value]) => !isDeepStrictEqual(old.event[field as keyof typeof event], value))
          const item: TimelineItem = changed ? { event: { ...event, revision: this.revision + 1 }, translation: { status: 'not-needed' } } : old
          if (changed) changes.push(item)
          items.set(id, item)
        }
        removedIds = [...this.items.keys()].filter((id) => !items.has(id))
        this.items = items
        this.revision++
      }
      this.snapshotKey = snapshot.key
      this.mapper.activity = activity(summary.value)
      this.link = 'connected'
      this.historyError = undefined
    } catch (err) {
      if (this.stopped || err instanceof SnapshotChanged) return
      this.link = 'disconnected'
      this.mapper.activity = 'unknown'
      this.historyError = '暂时无法读取 Antigravity 的本地会话记录'
    }
    if (changes.length || removedIds.length || this.link !== previousLink || this.mapper.activity !== previousActivity) {
      this.onUpdate(changes, removedIds)
    }
  }
}
