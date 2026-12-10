// Full-text search across the conversations on this machine. It searches what the timeline shows:
// the same mappers and visible-text rules the sources use, so system prompts, reasoning, thinking
// blocks, tool payloads and sub-agent records are never indexed. Read-only; nothing leaves the process.
import fs from 'node:fs/promises'
import { isAutomated } from '../../../shared/session-filter'
import { searchExcerpt, searchRole } from '../../../shared/session-search'
import type { Agent, SearchHit } from '../../../shared/types'
import { visibleSteps, type StepRow } from '../antigravity/antigravity-steps'
import { readSqliteSnapshot } from '../antigravity/sqlite-snapshot'
import { LogSource } from './log-source'
import { listLogSessions, type LogEntry, type LogHomes } from './log-discovery'
import { parsePiRecord, piText, savedPiBranch } from './pi-format'

interface SearchText {
  role: 'question' | 'answer' | 'step'
  text: string
}

const MAX_PER_SESSION = 3
const MAX_CACHE = 240
const cache = new Map<string, { stamp: string; texts: SearchText[] }>()

const ALL_STEPS = `
  SELECT idx, step_type, status, metadata,
         CASE WHEN step_type IN (14, 15)
                OR (step_type = 132 AND instr(metadata, CAST('run_command' AS BLOB)) > 0)
              THEN step_payload END AS step_payload
  FROM steps
  WHERE step_format = 0 AND step_type NOT IN (17, 23, 90, 98, 101)
  ORDER BY idx
`

/** The mappers decide what is visible; only their text is kept, not the whole timeline. */
async function logTexts(entry: LogEntry): Promise<SearchText[]> {
  if (entry.agent === 'antigravity') {
    const snapshot = await readSqliteSnapshot(entry.file, (db) => db.prepare(ALL_STEPS).all() as unknown as StepRow[])
    return visibleSteps(snapshot.value ?? []).flatMap(([, visible]) => (visible.originalText.trim() ? [{ role: searchRole(visible.kind), text: visible.originalText }] : []))
  }
  if (entry.agent === 'pi') {
    const content = await fs.readFile(entry.file, 'utf8')
    const records = content.split('\n').flatMap((line) => {
      const record = parsePiRecord(line)
      return record && record.type !== 'session' ? [record] : []
    })
    return savedPiBranch(records).flatMap((record) => {
      // Same rules as the timeline: user questions and assistant text only (no system prompt, no tool result).
      const role = record.message?.role
      if (record.type !== 'message' || !record.message || (role !== 'user' && role !== 'assistant')) return []
      const text = piText(record.message.content).trim()
      return text ? [{ role: role === 'user' ? 'question' as const : 'answer' as const, text }] : []
    })
  }
  const source = new LogSource('search', { agent: entry.agent, id: entry.id, file: entry.file, updatedAt: entry.updatedAt }, () => {})
  await source.start()
  source.stop()
  return source.mapper.snapshot().flatMap((item) => {
    const text = item.event.originalText.trim()
    return text && !item.event.progress ? [{ role: searchRole(item.event.kind), text }] : []
  })
}

async function textsOf(entry: LogEntry): Promise<SearchText[]> {
  const st = await fs.stat(entry.file).catch(() => null)
  if (!st) return []
  const stamp = `${st.size}:${st.mtimeMs}`
  const hit = cache.get(entry.file)
  if (hit?.stamp === stamp) return hit.texts
  const texts = await logTexts(entry).catch(() => [] as SearchText[])
  cache.set(entry.file, { stamp, texts })
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string)
  return texts
}

/**
 * Searches the recent conversations. `index` reports how many sessions were read (0 while none is
 * cached yet is still a valid answer), so the caller can show progress on the first, slow pass.
 */
export async function searchSessions(
  homes: LogHomes,
  rawQuery: string,
  limit = 200
): Promise<{ hits: SearchHit[]; scanned: number; indexed: number }> {
  const query = rawQuery.trim()
  if (query.length < 2) return { hits: [], scanned: 0, indexed: 0 }
  const needle = query.toLowerCase()
  const entries = await listLogSessions(homes)
  const hits: SearchHit[] = []
  let scanned = 0
  let indexed = 0
  const queue = [...entries]
  const worker = async (): Promise<void> => {
    for (let entry = queue.shift(); entry && hits.length < limit; entry = queue.shift()) {
      const wasCached = cache.has(entry.file)
      const texts = await textsOf(entry)
      scanned++
      if (!wasCached) indexed++
      for (const { role, text } of texts) {
        const snippet = searchExcerpt(text, needle)
        if (!snippet) continue
        hits.push({
          agent: entry.agent as Agent,
          id: entry.id,
          title: entry.agent === 'antigravity' ? entry.name ?? '' : '',
          cwd: entry.cwd,
          preview: entry.preview,
          updatedAt: entry.updatedAt,
          automated: isAutomated(entry),
          role,
          snippet
        })
        if (hits.filter((hit) => hit.agent === entry.agent && hit.id === entry.id).length >= MAX_PER_SESSION) break
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return { hits: hits.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit), scanned, indexed }
}

/** Test helper: forget the per-file text cache. */
export function clearSearchCache(): void {
  cache.clear()
}
