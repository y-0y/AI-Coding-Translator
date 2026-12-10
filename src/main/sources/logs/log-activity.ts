import fs from 'node:fs/promises'
import type { AgentActivity } from '../../../shared/types'
import { isTaskNotification, parseRecord, promptOf, WAITING_TOOLS } from './claude-transcript'
import { INTERRUPTED } from '../claude/transcript-tail'
import type { JsonlAgent } from './log-discovery'
import { parsePiRecord, piActivity, savedPiBranch } from './pi-format'

/** An unfinished turn without a recent write may belong to a closed CLI. */
export const STALE_MS = 15 * 60_000

const CHUNK_SIZE = 1024 * 1024

function codexBoundary(line: string): AgentActivity {
  // Avoid parsing the potentially large tool outputs and other non-boundary records.
  if (!/"type"\s*:\s*"(?:task_started|task_complete|turn_aborted)"/.test(line)) return 'unknown'
  const record = parseRecord(line)
  if (record?.type !== 'event_msg') return 'unknown'
  const type = (record.payload as { type?: string } | undefined)?.type
  if (type === 'task_started') return 'working'
  return type === 'task_complete' || type === 'turn_aborted' ? 'idle' : 'unknown'
}

/**
 * Only turn boundaries are used; no message text leaves this process. Scans from the newest record:
 * the first boundary found decides. Claude turns start with a question or with a background-task
 * notification (Claude carries on by itself); a pending question / plan tool means "waiting for you".
 */
export function logActivity(agent: JsonlAgent, lines: string[]): AgentActivity {
  if (agent === 'pi') {
    const branch = savedPiBranch(lines.flatMap((line) => {
      const record = parsePiRecord(line)
      return record ? [record] : []
    }))
    for (let i = branch.length - 1; i >= 0; i--) {
      const activity = piActivity(branch[i])
      if (activity !== 'unknown') return activity
    }
    return 'unknown'
  }
  const answered = new Set<string>() // tool calls with a result in a newer record
  for (let i = lines.length - 1; i >= 0; i--) {
    if (agent === 'codex') {
      const status = codexBoundary(lines[i])
      if (status !== 'unknown') return status
      continue
    }
    const r = parseRecord(lines[i])
    if (!r) continue
    if (r.type === 'system' && r.subtype === 'turn_duration') return 'idle'
    const message = r.message as { stop_reason?: string; content?: Array<{ type?: string; text?: string; id?: string; name?: string; tool_use_id?: string }> } | undefined
    if (r.type === 'user') {
      const content = (r.message as { content?: unknown } | undefined)?.content
      if (typeof content === 'string' && INTERRUPTED.test(content)) return 'idle'
      if (Array.isArray(content) && content.some((block) => block?.type === 'text' && typeof block.text === 'string' && INTERRUPTED.test(block.text))) return 'idle'
      if (Array.isArray(content)) for (const block of content) if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') answered.add(block.tool_use_id)
    }
    if (r.type === 'assistant' && message?.stop_reason === 'end_turn' && message.content?.some((block) => block.type === 'text' && block.text)) return 'idle'
    if (r.type === 'assistant' && message?.content?.some((block) => block.type === 'tool_use' && WAITING_TOOLS.has(block.name ?? '') && !answered.has(block.id ?? ''))) return 'waiting-user'
    if (r.type === 'user' && (promptOf(r) !== undefined || isTaskNotification(r))) return 'working'
  }
  return 'unknown'
}

/** Codex can produce megabytes in one turn, so search backward by complete records. */
async function scanCodexLog<T>(file: string, match: (line: string) => T | undefined): Promise<T | undefined> {
  const handle = await fs.open(file, 'r')
  try {
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.min(size, CHUNK_SIZE))
    let lineEnd: number | undefined
    for (let end = size; end > 0;) {
      const start = Math.max(0, end - buffer.length)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
      for (let i = bytesRead - 1; i >= 0; i--) {
        if (buffer[i] !== 10 && (start !== 0 || i !== 0)) continue
        const lineStart = start + i + (buffer[i] === 10 ? 1 : 0)
        if (lineEnd !== undefined && lineEnd > lineStart) {
          // Long records are never turn boundaries. Their prefix still has the event timestamp.
          const length = Math.min(lineEnd - lineStart, CHUNK_SIZE)
          const line = lineStart + length <= start + bytesRead
            ? buffer.toString('utf8', lineStart - start, lineStart - start + length)
            : await handle.read(Buffer.alloc(length), 0, length, lineStart).then(({ buffer: record, bytesRead: count }) => record.toString('utf8', 0, count))
          const result = match(line)
          if (result !== undefined) return result
        }
        lineEnd = start + i
      }
      end = start
    }
  } finally {
    await handle.close()
  }
}

/** Timestamp from the newest complete Codex event envelope. No message payload is parsed here. */
export function readCodexEventTime(file: string): Promise<number | undefined> {
  return scanCodexLog(file, (line) => {
    const header = /^\s*\{\s*"timestamp"\s*:\s*"([^"]+)"\s*,\s*(?:"ordinal"\s*:\s*\d+\s*,\s*)?"type"\s*:\s*"event_msg"\s*,/.exec(line)
    if (!header) return undefined
    const at = Date.parse(header[1])
    return Number.isFinite(at) ? at : undefined
  })
}

export async function readLogActivity(agent: JsonlAgent, file: string, updatedAt: number): Promise<AgentActivity> {
  if (Date.now() - updatedAt >= STALE_MS) return 'unknown'
  if (agent === 'codex') {
    return (await scanCodexLog(file, (line) => {
      const status = codexBoundary(line)
      return status === 'unknown' ? undefined : status
    })) ?? 'unknown'
  }

  const handle = await fs.open(file, 'r')
  try {
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.min(size, CHUNK_SIZE))
    const start = size - buffer.length
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n')
    if (start > 0) lines.shift()
    lines.pop() // drop the terminal empty element or an incomplete record
    return logActivity(agent, lines)
  } finally {
    await handle.close()
  }
}
