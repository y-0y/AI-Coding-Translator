import crypto from 'node:crypto'
import { isAutomated } from '../../shared/session-filter'
import type { Agent, LogSession, SearchHit, SessionSummary, SessionUpdate, TimelineItem } from '../../shared/types'
import { AntigravitySource } from '../sources/antigravity/antigravity-source'
import { ClaudeHookMapper } from '../sources/claude/claude-mapper'
import { readClaudeBackgroundOutput } from '../sources/claude/background-output'
import { readCodexNames } from '../sources/codex/codex-names'
import { defaultLogHomes, listLogSessions, type LogEntry, type LogHomes } from '../sources/logs/log-discovery'
import { searchSessions } from '../sources/logs/content-search'
import { LogSource, EARLIER_TURNS } from '../sources/logs/log-source'
import { PiSource } from '../sources/logs/pi-source'
import { readLogActivity } from '../sources/logs/log-activity'
import type { TranslationCoordinator } from '../translation/coordinator'
import { loadImageFile } from './prompt-image'

interface Session {
  id: string
  entry: LogEntry
  observer: LogSource | AntigravitySource | PiSource
}

const SOURCE_LIMIT = 40
const busy = (session: LogSession): number => Number(session.activity === 'working' || session.activity === 'waiting-user')

export class SessionManager {
  private sessions = new Map<string, Session>()
  private codexNames = new Map<string, string>()

  constructor(
    private readonly emit: (update: SessionUpdate) => void,
    private readonly translation: TranslationCoordinator,
    private readonly logHomes: LogHomes = defaultLogHomes()
  ) {}

  async listLogSessions(): Promise<LogSession[]> {
    const [entries, names] = await Promise.all([listLogSessions(this.logHomes), readCodexNames(this.logHomes.codexHome)])
    const before = this.codexNames
    this.codexNames = names
    for (const session of this.sessions.values()) {
      const { agent, id } = session.entry
      if (agent === 'codex' && before.get(id) !== names.get(id)) this.emit({ session: this.summary(session), items: [] })
    }
    const list = await Promise.all(entries.map(async (entry): Promise<LogSession> => {
      const { agent, id, cwd, preview, origin, updatedAt } = entry
      const active = this.sessions.get(`${agent}:${id}`)?.observer
      const activity = active?.link === 'connected' ? active.mapper.activity : agent === 'antigravity'
        ? entry.activity
        : await readLogActivity(agent, entry.file, updatedAt).catch(() => 'unknown' as const)
      const name = agent === 'codex' ? names.get(id) : agent === 'antigravity' ? entry.name : undefined
      return { agent, id, cwd, preview, origin, updatedAt, activity, name }
    }))
    const shown = new Map<string, number>()
    return list.sort((a, b) => busy(b) - busy(a) || b.updatedAt - a.updatedAt).filter((entry) => {
      const key = isAutomated(entry) ? 'automated' : entry.agent
      const count = shown.get(key) ?? 0
      shown.set(key, count + 1)
      return count < SOURCE_LIMIT
    })
  }

  /** Resolve the origin file by provider and id. The renderer never supplies an origin path. */
  async attachLog(agent: Agent, id: string): Promise<SessionSummary | string> {
    const key = `${agent}:${id}`
    const current = this.sessions.get(key)
    if (current) return this.summary(current)
    const entry = (await listLogSessions(this.logHomes)).find((candidate) => candidate.agent === agent && candidate.id === id)
    if (!entry) return '找不到该会话记录（可能已超过 3 天没有更新）'
    // The lookup yields to other requests. Register synchronously after checking again.
    const opened = this.sessions.get(key)
    if (opened) return this.summary(opened)

    const sid = crypto.randomUUID()
    const onUpdate = (items: TimelineItem[], removedIds?: string[]): void => {
      if (this.sessions.get(key) === session) this.emit({ session: this.summary(session), items: this.translation.decorate(items), removedIds })
    }
    const observer = entry.agent === 'antigravity' ? new AntigravitySource(sid, entry, onUpdate)
      : entry.agent === 'pi' ? new PiSource(sid, entry, onUpdate) : new LogSource(sid, entry, onUpdate)
    const session = { id: sid, entry, observer }
    this.sessions.set(key, session)
    const summary = this.summary(session)
    this.emit({ session: summary, items: [] })
    void observer.start()
    return summary
  }

  /** Full-text search over the recent conversations (same folders the list uses). */
  async search(query: string): Promise<{ hits: SearchHit[]; scanned: number; indexed: number }> {
    return searchSessions(this.logHomes, query)
  }

  projectDirectory(id: string): string | undefined {
    return this.byId(id)?.entry.cwd
  }

  async backgroundOutput(sessionId: string, taskId: string): Promise<{ text: string; truncated: boolean } | null> {
    const session = this.byId(sessionId)
    if (!session || !(session.observer.mapper instanceof ClaudeHookMapper)) return null
    const mapper = session.observer.mapper
    const command = mapper.backgroundCommands().find((task) => task.id === taskId)
    if (!command) return null
    const generation = mapper.generation
    const output = await readClaudeBackgroundOutput(session.entry.cwd, session.entry.id, taskId, mapper.backgroundFile(taskId)).catch(() => null)
    return this.byId(sessionId) === session && mapper.generation === generation ? output : null
  }

  list(): SessionUpdate[] {
    return [...this.sessions.values()].map((session) => ({ session: this.summary(session), items: this.translation.decorate(session.observer.visible()) }))
  }

  /** Shows the next turns before the window. Returns how many turns are still hidden (-1: unknown session). */
  async loadEarlier(id: string): Promise<number> {
    const session = this.byId(id)
    if (!session) return -1
    await session.observer.loadEarlier(EARLIER_TURNS)
    return this.byId(id) === session ? session.observer.earlierTurns : -1
  }

  async promptImage(sessionId: string, eventId: string, index: number): Promise<string | null> {
    const image = this.byId(sessionId)?.observer.mapper.get(eventId)?.event.images?.[index]
    if (image?.src) return image.src
    return image?.path ? loadImageFile(image.path) : null
  }

  refreshItem(sessionId: string, eventId: string): void {
    const session = this.byId(sessionId)
    const item = session?.observer.mapper.get(eventId)
    if (session && item) this.emit({ session: this.summary(session), items: this.translation.decorate([item]) })
  }

  refreshAll(): void {
    for (const update of this.list()) this.emit(update)
  }

  async close(id: string): Promise<boolean> {
    const session = this.byId(id)
    if (!session) return false
    this.sessions.delete(`${session.entry.agent}:${session.entry.id}`)
    this.translation.forgetSession(id)
    await session.observer.stop()
    return true
  }

  async dispose(): Promise<void> {
    const stopping = [...this.sessions.values()].map(({ observer }) => observer.stop())
    this.sessions.clear()
    await Promise.all(stopping)
  }

  private byId(id: string): Session | undefined {
    return [...this.sessions.values()].find((session) => session.id === id)
  }

  private summary(session: Session): SessionSummary {
    const { entry, observer } = session
    return {
      id: session.id,
      agent: entry.agent,
      projectDir: entry.cwd,
      createdAt: entry.updatedAt,
      generation: observer.mapper.generation,
      link: observer.link,
      threadId: entry.id,
      name: entry.agent === 'codex' ? this.codexNames.get(entry.id) : entry.agent === 'antigravity' ? entry.name : undefined,
      historyError: observer.historyError,
      activity: observer.mapper.activity,      backgroundCommands: observer.mapper instanceof ClaudeHookMapper ? observer.mapper.backgroundCommands() : undefined,
      cliVersion: entry.agent === 'antigravity' ? undefined : entry.cliVersion,
      earlierTurns: observer.earlierTurns,
      origin: 'log'
    }
  }
}
