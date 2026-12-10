import type { AgentActivity, PromptImage } from '../../../shared/types'

export const PI_SESSION_ID = /^[a-z0-9._-]+$/i

interface PiBlock {
  type?: string
  text?: unknown
  id?: unknown
  name?: unknown
  arguments?: { command?: unknown }
  data?: unknown
  mimeType?: unknown
}

export interface PiRecord {
  type?: string
  id?: string
  parentId?: string | null
  timestamp?: string
  version?: number
  cwd?: string
  message?: {
    role?: string
    content?: string | PiBlock[]
    stopReason?: string
    toolCallId?: string
    isError?: boolean
  }
}

export function parsePiRecord(line: string): PiRecord | undefined {
  try {
    return (JSON.parse(line) as PiRecord | null) ?? undefined
  } catch {
    return undefined // A writer can leave an incomplete JSON line at the end.
  }
}

export function piText(content: string | PiBlock[] | undefined): string {
  if (typeof content === 'string') return content
  return content?.flatMap((block) => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n') ?? ''
}

export function piPromptImages(content: string | PiBlock[] | undefined): PromptImage[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((block) => block.type === 'image' && typeof block.mimeType === 'string' &&
    /^image\/(?:png|jpeg|webp|gif)$/.test(block.mimeType) && typeof block.data === 'string'
    ? [{ src: `data:${block.mimeType};base64,${block.data}` }] : [])
}

export function piActivity(record: PiRecord | undefined): AgentActivity {
  if (record?.type !== 'message') return 'unknown'
  const message = record.message
  if (message?.role === 'user' || message?.role === 'toolResult') return 'working'
  if (message?.role !== 'assistant') return 'unknown'
  if (message.stopReason === 'toolUse') return 'working'
  return message.stopReason ? 'idle' : 'unknown'
}

/** Pi restores the last persisted leaf. Entries such as compaction and labels still link ancestors. */
export function savedPiBranch(records: PiRecord[]): PiRecord[] {
  const entries = new Map<string, PiRecord>()
  for (const record of records) if (typeof record.id === 'string' && record.type !== 'session') entries.set(record.id, record)
  const branch: PiRecord[] = []
  let record = [...entries.values()].at(-1)
  while (record) {
    branch.push(record)
    entries.delete(record.id!)
    record = record.parentId ? entries.get(record.parentId) : undefined
  }
  return branch.reverse()
}
