import type { Agent, AgentActivity, LogSession } from '../../shared/types'
import { isAutomated } from '../../shared/session-filter'
import { withoutImageMarkers } from './step-groups'

export const AGENT_NAMES: Record<Agent, string> = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity', pi: 'Pi CLI' }

const ORIGIN_LABELS: Record<string, string> = {
  'Codex Desktop': '桌面端',
  codex_work_desktop: '桌面端',
  'codex-tui': 'CLI',
  cli: 'CLI',
  codex_exec: '自动运行',
  '@agentclientprotocol/codex-acp': 'ACP',
  'sdk-cli': 'SDK',
  orca_desktop: 'Orca 桌面端',
  orca: 'Orca'
}

export function formatOrigin(origin?: string): string | undefined {
  if (!origin) return undefined
  if (ORIGIN_LABELS[origin]) return ORIGIN_LABELS[origin]
  if (origin.startsWith('@') && origin.includes('/')) return origin.split('/').pop() || origin
  return origin
}

export interface RecentEntry {
  key: string
  agent: Agent
  id: string
  title: string
  subtitle?: string
  folder: string
  cwd: string
  at: number
  activity?: AgentActivity
  origin?: string
  rawOrigin?: string
  automated: boolean
}

export interface SessionGroup {
  id: string
  label: string
  meta?: string
  kind: 'active' | 'time' | 'project'
  entries: RecentEntry[]
  activeCount: number
}

const firstLine = (s: string): string => withoutImageMarkers(s).split(/\r?\n/).find((l) => l.trim())?.trim() ?? ''

export const isEntryBusy = (entry: Pick<RecentEntry, 'activity'>): boolean =>
  entry.activity === 'working' || entry.activity === 'waiting-user'

export function recentSessions(logs: LogSession[], showAutomated = false): RecentEntry[] {
  const busy = (session: LogSession): number => Number(session.activity === 'working' || session.activity === 'waiting-user')
  return logs.filter((session) => showAutomated || !isAutomated(session))
    .sort((a, b) => busy(b) - busy(a) || b.updatedAt - a.updatedAt)
    .map((session) => {
      const previewLine = firstLine(session.preview)
      const savedName = session.name?.trim()
      const title = savedName || (previewLine || (session.preview ? '（图片）' : '还没有提问'))
      const subtitle = savedName && previewLine && previewLine.toLowerCase() !== savedName.toLowerCase() ? previewLine : undefined
      return {
        key: `${session.agent}:${session.id}`,
        agent: session.agent,
        id: session.id,
        title,
        subtitle,
        folder: session.cwd.split(/[\\/]/).filter(Boolean).pop() ?? session.cwd,
        cwd: session.cwd,
        at: session.updatedAt,
        activity: session.activity,
        origin: formatOrigin(session.origin),
        rawOrigin: session.origin,
        automated: isAutomated(session)
      }
    })
}

export function matchesEntry(entry: RecentEntry, rawQuery: string): boolean {
  const text = rawQuery.trim().toLowerCase()
  if (!text) return true
  const haystack = `${entry.title} ${entry.subtitle ?? ''} ${entry.folder} ${entry.cwd} ${AGENT_NAMES[entry.agent]} ${entry.origin ?? ''} ${entry.rawOrigin ?? ''} ${entry.id}`.toLowerCase()
  return haystack.includes(text)
}

export function groupByTime(entries: RecentEntry[], now = Date.now()): SessionGroup[] {
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0)
  const today = day(now)
  const buckets: Record<'active' | 'today' | 'yesterday' | 'earlier', RecentEntry[]> = {
    active: [],
    today: [],
    yesterday: [],
    earlier: []
  }
  for (const entry of entries) {
    if (isEntryBusy(entry)) {
      buckets.active.push(entry)
      continue
    }
    const days = Math.round((today - day(entry.at)) / 86_400_000)
    if (days <= 0) buckets.today.push(entry)
    else if (days === 1) buckets.yesterday.push(entry)
    else buckets.earlier.push(entry)
  }
  const defs: Array<{ id: keyof typeof buckets; label: string; kind: SessionGroup['kind'] }> = [
    { id: 'active', label: '正在进行', kind: 'active' },
    { id: 'today', label: '今天', kind: 'time' },
    { id: 'yesterday', label: '昨天', kind: 'time' },
    { id: 'earlier', label: '更早', kind: 'time' }
  ]
  return defs
    .filter((def) => buckets[def.id].length > 0)
    .map((def) => ({
      id: def.id,
      label: def.label,
      kind: def.kind,
      entries: buckets[def.id],
      activeCount: buckets[def.id].filter(isEntryBusy).length
    }))
}

export function groupByProject(entries: RecentEntry[]): SessionGroup[] {
  const byKey = new Map<string, SessionGroup>()
  for (const entry of entries) {
    const key = entry.cwd ? entry.cwd.toLowerCase() : '__none__'
    let group = byKey.get(key)
    if (!group) {
      group = {
        id: `project:${key}`,
        label: entry.folder || '未指定目录',
        meta: entry.cwd || undefined,
        kind: 'project',
        entries: [],
        activeCount: 0
      }
      byKey.set(key, group)
    }
    group.entries.push(entry)
    if (isEntryBusy(entry)) group.activeCount++
  }
  return [...byKey.values()].sort((a, b) => {
    const aBusy = Number(a.activeCount > 0)
    const bBusy = Number(b.activeCount > 0)
    if (aBusy !== bBusy) return bBusy - aBusy
    return (b.entries[0]?.at ?? 0) - (a.entries[0]?.at ?? 0)
  })
}

export function formatExactTime(at: number): string {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function timeAgo(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const day = (t: number): number => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days === 0) return `${Math.floor(min / 60)} 小时前`
  if (days === 1) return '昨天'
  const d = new Date(at)
  return days < 7 ? `${days} 天前` : `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

export function compactTimeAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}
