// Lists recent Codex / Claude Code sessions from the files the CLIs write themselves, whichever
// program started them. Read-only; only the beginning of each file is read (header, first question).
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Agent } from '../../../shared/types'
import { listAntigravityEntries, type AntigravityEntry } from '../antigravity/antigravity-source'
import { readCodexEventTime, STALE_MS } from './log-activity'
import { firstRolloutPrompt, parseRolloutMeta } from './codex-rollout'
import { parseRecord, promptOf } from './claude-transcript'
import { parsePiRecord, PI_SESSION_ID, piPromptImages, piText } from './pi-format'

export type JsonlAgent = Exclude<Agent, 'antigravity'>

export type JsonlLogEntry = ({ agent: 'codex' } | { agent: 'claude' } | { agent: 'pi' }) & {
  id: string
  file: string
  cwd: string
  preview: string
  /** Program that started it, as recorded (Codex originator / Claude entrypoint). */
  origin?: string
  cliVersion?: string
  /** Last write to the file (ms). */
  updatedAt: number
}

export type LogEntry = JsonlLogEntry | AntigravityEntry

export interface LogHomes {
  codexHome: string
  claudeHome: string
  claudeDesktopRoots?: string[]
  claudeDesktopProfiles?: string
  antigravityHomes?: string[]
  piSessions?: string
}

/** The CLIs' own data folders (same environment overrides the CLIs honour). */
export function defaultLogHomes(): LogHomes {
  return {
    codexHome: process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
    claudeHome: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
    claudeDesktopRoots: process.env.APPDATA ? [path.join(process.env.APPDATA, 'Claude', 'local-agent-mode-sessions')] : [],
    claudeDesktopProfiles: process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Claude-Data') : undefined,
    antigravityHomes: ['antigravity', 'antigravity-cli', 'antigravity-ide'].map((name) => path.join(os.homedir(), '.gemini', name)),
    piSessions: process.env.PI_CODING_AGENT_SESSION_DIR || path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent'), 'sessions')
  }
}

/** Sessions written to in the last 3 days, newest first. */
export const RECENT_MS = 3 * 24 * 3600 * 1000
const HEAD_BYTES = 1 << 20
const SESSION_ID = /^[0-9a-f-]{8,64}$/i

/**
 * Parsed file heads (id, cwd, first question, origin never change once the first question is written),
 * so a repeated listing (the sidebar refreshes it) only lists and stats the files.
 */
type Head = Omit<JsonlLogEntry, 'updatedAt'>
const heads = new Map<string, Head | null>()

export async function listLogSessions(homes: LogHomes, now = Date.now()): Promise<LogEntry[]> {
  const since = now - RECENT_MS
  const [codex, claude, desktop, antigravity, pi] = await Promise.all([
    codexLogs(homes.codexHome, since, now),
    claudeLogs(homes.claudeHome, since),
    claudeDesktopLogs(homes, since),
    listAntigravityEntries(homes.antigravityHomes ?? [], since, now),
    homes.piSessions ? piLogs(homes.piSessions, since) : []
  ])
  const unique = new Map<string, LogEntry>()
  for (const entry of [...codex, ...claude, ...desktop, ...antigravity, ...pi].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = `${entry.agent}:${entry.id}`
    if (!unique.has(key)) unique.set(key, entry)
  }
  return [...unique.values()]
}

async function piLogs(root: string, since: number): Promise<JsonlLogEntry[]> {
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  const out: JsonlLogEntry[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
    const file = path.join(entry.parentPath, entry.name)
    const st = await fs.stat(file).catch(() => null)
    if (!st || st.mtimeMs < since) continue
    const cached = heads.get(file)
    if (cached?.agent === 'pi') {
      out.push({ ...cached, updatedAt: st.mtimeMs })
      continue
    }
    const [header, ...lines] = await headLines(file)
    const meta = header ? parsePiRecord(header) : undefined
    if (meta?.type !== 'session' || typeof meta.id !== 'string' || !PI_SESSION_ID.test(meta.id) || typeof meta.cwd !== 'string' || (meta.version !== 2 && meta.version !== 3)) continue
    let preview = ''
    for (const line of lines) {
      if (!/"role"\s*:\s*"user"/.test(line)) continue
      const record = parsePiRecord(line)
      if (record?.type !== 'message' || record.message?.role !== 'user') continue
      preview = piText(record.message.content).trim() || (piPromptImages(record.message.content).length ? '[Image #1]' : '')
      if (preview) break
    }
    const head = { agent: 'pi' as const, id: meta.id, file, cwd: meta.cwd, preview, origin: 'cli' }
    if (preview) remember(file, head)
    out.push({ ...head, updatedAt: st.mtimeMs })
  }
  return out
}

/** Resuming a conversation still appends to the file in its original day directory. */
async function codexLogs(home: string, since: number, now: number): Promise<JsonlLogEntry[]> {
  const entries = await fs.readdir(path.join(home, 'sessions'), { recursive: true, withFileTypes: true }).catch(() => [])
  const out: JsonlLogEntry[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl')) continue
    const file = path.join(entry.parentPath, entry.name)
    const st = await fs.stat(file).catch(() => null)
    if (!st || Math.max(st.mtimeMs, st.ctimeMs) < since) continue
    // Windows may hold mtime at the last flush while Codex appends. ctime tells us when
    // to check the record itself, without treating a copied or touched old log as recent.
    const updatedAt = now - st.mtimeMs >= STALE_MS && st.ctimeMs > st.mtimeMs
      ? Math.max(st.mtimeMs, (await readCodexEventTime(file).catch(() => undefined)) ?? 0)
      : st.mtimeMs
    if (updatedAt < since) continue
    const head = heads.has(file) ? heads.get(file) : await codexHead(file)
    if (head) out.push({ ...head, updatedAt })
  }
  return out
}

async function codexHead(file: string): Promise<Head | null> {
  const lines = await headLines(file)
  const meta = lines[0] ? parseRolloutMeta(lines[0]) : undefined
  // Not a user conversation: remembered as such (the header never changes).
  if (!meta) return null // the file may have been discovered before the first record was written
  if (meta.subagent || !SESSION_ID.test(meta.threadId)) return remember(file, null)
  const preview = firstRolloutPrompt(lines)
  const head = { agent: 'codex' as const, id: meta.threadId, file, cwd: meta.cwd, preview: preview ?? '', origin: meta.originator, cliVersion: meta.cliVersion }
  return preview === undefined ? head : remember(file, head)
}

function remember(file: string, head: Head | null): Head | null {
  heads.set(file, head)
  return head
}

/** ~/.claude/projects/<encoded cwd>/<session id>.jsonl (sub-agent transcripts live in sub-folders: skipped). */
async function claudeLogs(home: string, since: number, desktop = false): Promise<JsonlLogEntry[]> {
  const root = path.join(home, 'projects')
  const out: JsonlLogEntry[] = []
  for (const d of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue
    const dir = path.join(root, d.name)
    for (const n of await fs.readdir(dir).catch(() => [] as string[])) {
      const id = n.endsWith('.jsonl') ? n.slice(0, -'.jsonl'.length) : ''
      if (!SESSION_ID.test(id)) continue
      const file = path.join(dir, n)
      const st = await fs.stat(file).catch(() => null)
      if (!st?.isFile() || st.mtimeMs < since) continue
      const cached = heads.get(file)
      if (cached) {
        out.push({ ...cached, origin: desktop ? '桌面端' : cached.origin, updatedAt: st.mtimeMs })
        continue
      }
      let cwd: string | undefined
      let version: string | undefined
      let origin: string | undefined
      let preview: string | undefined
      for (const line of await headLines(file)) {
        if (!line.includes('"type":"user"')) continue // only user records are parsed here
        const r = parseRecord(line)
        if (r?.type !== 'user') continue
        cwd ??= typeof r.cwd === 'string' ? r.cwd : undefined
        version ??= typeof r.version === 'string' ? r.version : undefined
        origin ??= typeof r.entrypoint === 'string' ? r.entrypoint : undefined
        preview ??= promptOf(r)
        if (cwd && preview !== undefined) break
      }
      if (!cwd) continue // no question yet
      const head = { agent: 'claude' as const, id, file, cwd, preview: preview?.trim() ?? '', origin: desktop ? '桌面端' : origin, cliVersion: version }
      if (preview !== undefined) heads.set(file, head)
      out.push({ ...head, updatedAt: st.mtimeMs })
    }
  }
  return out
}

async function directories(root: string): Promise<string[]> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(root, entry.name))
}

async function claudeDesktopLogs(homes: LogHomes, since: number): Promise<JsonlLogEntry[]> {
  const profiles = homes.claudeDesktopProfiles ? await directories(homes.claudeDesktopProfiles) : []
  const roots = [
    ...(homes.claudeDesktopRoots ?? []),
    ...profiles.filter((profile) => path.basename(profile).startsWith('claude_')).map((profile) => path.join(profile, 'local-agent-mode-sessions'))
  ]
  // Legacy Windows Desktop Code sessions keep an isolated CLI config under org/space/local_*.
  const orgs = (await Promise.all(roots.map(directories))).flat()
  const spaces = (await Promise.all(orgs.map(directories))).flat()
  const sessions = (await Promise.all(spaces.map(directories))).flat().filter((dir) => path.basename(dir).startsWith('local_'))
  return (await Promise.all(sessions.map((dir) => claudeLogs(path.join(dir, '.claude'), since, true)))).flat()
}

/** Complete lines within the first HEAD_BYTES of a file. */
async function headLines(file: string): Promise<string[]> {
  const fh = await fs.open(file, 'r').catch(() => null) // removed or locked since the listing
  if (!fh) return []
  const buf = Buffer.alloc(HEAD_BYTES)
  const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0).finally(() => fh.close())
  const data = buf.subarray(0, bytesRead)
  const end = bytesRead < HEAD_BYTES ? bytesRead : data.lastIndexOf(0x0a)
  return end <= 0 ? [] : data.subarray(0, end).toString('utf8').split('\n').filter((l) => l.trim())
}

