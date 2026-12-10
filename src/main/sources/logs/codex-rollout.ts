// Codex rollout files (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl) -> App Server notifications, so
// the CodexMapper that handles the live protocol also handles sessions started by any other program
// (plain `codex` in another terminal, the Codex / ChatGPT desktop app). Pure, no I/O.
//
// Privacy: only the `session_meta` header and `event_msg` records are used. `response_item` records
// (developer instructions, AGENTS.md, raw model input) and reasoning are never read.
// Shapes were surveyed from Codex 0.166 rollouts: items are written once, when completed
// (no item_started); approval requests are not recorded.
import { fileURLToPath } from 'node:url'
import { codexRequestText } from '../codex/request-text'

type Obj = Record<string, unknown>
export interface Notification {
  method: string
  params: Obj
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

export interface RolloutMeta {
  threadId: string
  cwd: string
  /** Program that started the session, e.g. codex-tui, Codex Desktop. */
  originator?: string
  cliVersion?: string
  /** Sub-agent threads are part of another conversation: not offered on their own. */
  subagent: boolean
}

/** The header record (first line of a rollout). */
export function parseRolloutMeta(line: string): RolloutMeta | undefined {
  const r = parse(line)
  if (r?.type !== 'session_meta') return undefined
  const p = obj(r.payload)
  const threadId = str(p.id)
  const cwd = str(p.cwd)
  if (!threadId || !cwd) return undefined
  const source = p.source
  return {
    threadId,
    cwd,
    originator: str(p.originator),
    cliVersion: str(p.cli_version),
    subagent: (typeof source === 'object' && source !== null) || /agent/i.test(str(p.thread_source) ?? '')
  }
}

/** First user prompt in the given lines (preview in the session list). */
export function firstRolloutPrompt(lines: string[]): string | undefined {
  for (const line of lines) {
    if (!line.includes('"UserMessage"')) continue
    const p = obj(parse(line)?.payload)
    const item = obj(p.item)
    if (p.type === 'item_completed' && item.type === 'UserMessage') return codexRequestText(userText(item)).trim() || undefined
  }
  return undefined
}

/** True for the record that starts a turn (used to keep only the last turns of a long history). */
export const isRolloutTurnStart = (n: Notification): boolean => n.method === 'turn/started'

/** One rollout line -> zero or more App Server notifications for `threadId`. */
export function rolloutToNotifications(line: string, threadId: string): Notification[] {
  const r = parse(line)
  if (r?.type !== 'event_msg') return []
  const p = obj(r.payload)
  const turnId = str(p.turn_id)
  switch (p.type) {
    case 'task_started':
      return turnId ? [{ method: 'turn/started', params: { threadId, turn: { id: turnId } } }] : []
    case 'task_complete':
      return turnId ? [{ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } }] : []
    case 'turn_aborted':
      return turnId ? [{ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'interrupted' } } }] : []
    case 'error':
      return [{ method: 'error', params: { threadId, error: { message: str(p.message) ?? 'error' } } }]
    case 'item_completed': {
      const item = normalizeItem(obj(p.item))
      return item ? [{ method: 'item/completed', params: { threadId, turnId, item } }] : []
    }
  }
  return []
}

/** Rollout item (PascalCase, snake_case fields) -> App Server ThreadItem shape. Unknown or hidden: undefined. */
function normalizeItem(it: Obj): Obj | undefined {
  const id = str(it.id)
  if (!id) return undefined
  switch (it.type) {
    case 'UserMessage':
      return {
        type: 'userMessage',
        id,
        content: [
          { type: 'text', text: userText(it) },
          // Attached pictures: the rollout records the local file (App Server shape: localImage).
          ...arr(it.content).filter((c) => c.type === 'local_image' && str(c.path)).map((c) => ({ type: 'localImage', path: localPath(c.path) }))
        ]
      }
    case 'AgentMessage':
      return { type: 'agentMessage', id, text: arr(it.content).map((c) => str(c.text) ?? '').join('') }
    case 'CommandExecution':
      return {
        type: 'commandExecution',
        id,
        command: commandLine(it.command),
        cwd: localPath(it.cwd),
        commandActions: arr(it.parsed_cmd).map((c) => ({ type: ACTION[String(c.type)] ?? c.type, command: c.cmd, name: c.name, path: c.path, query: c.query })),
        status: STATUS[String(it.status)] ?? it.status,
        aggregatedOutput: it.aggregated_output,
        exitCode: it.exit_code
      }
    case 'FileChange':
      return {
        type: 'fileChange',
        id,
        status: STATUS[String(it.status)] ?? it.status,
        changes: Object.entries(obj(it.changes)).map(([path, raw]) => {
          const c = obj(raw)
          const kind = c.type === 'update' ? { type: 'update', move_path: c.move_path ?? null } : { type: c.type }
          return { path, kind, diff: str(c.unified_diff) ?? str(c.content) ?? '' }
        })
      }
    case 'McpToolCall':
      // The tool result is not copied (it can be large and is not shown).
      return { type: 'mcpToolCall', id, server: it.server, tool: it.tool, arguments: it.arguments, status: STATUS[String(it.status)] ?? it.status }
    case 'Extension':
      if (it.kind !== 'web.search') return undefined // e.g. clock.sleep: internal
      return { type: 'webSearch', id, query: str(it.query) ?? '', action: webAction(obj(it.action)) }
    case 'ImageView':
      return { type: 'imageView', id, path: localPath(it.path) }
    case 'SubAgentActivity':
      return { type: 'subAgentActivity', id, kind: it.kind }
    case 'ContextCompaction':
      return { type: 'contextCompaction', id }
  }
  return undefined // Reasoning (never shown) and types not surveyed yet
}

const STATUS: Record<string, string> = { in_progress: 'inProgress' }
const ACTION: Record<string, string> = { list_files: 'listFiles' }

function webAction(a: Obj): Obj {
  const queries = Array.isArray(a.queries) ? a.queries.filter((q) => typeof q === 'string') : []
  return { type: a.type === 'open_page' ? 'openPage' : a.type === 'find_in_page' ? 'findInPage' : a.type, query: str(a.query) ?? queries[0], url: a.url, pattern: a.pattern }
}

function userText(item: Obj): string {
  return arr(item.content)
    .filter((c) => c.type === 'text')
    .map((c) => String(c.text ?? ''))
    .join('\n')
}

/** argv array as one command line (quoted where needed); strings are kept. */
function commandLine(v: unknown): string {
  if (!Array.isArray(v)) return String(v ?? '')
  return v.map((a) => (/[\s"]/.test(String(a)) ? JSON.stringify(String(a)) : String(a))).join(' ')
}

/** Rollouts store some paths as file:// URLs. */
function localPath(v: unknown): string | undefined {
  const s = str(v)
  if (!s?.startsWith('file:')) return s
  try {
    return fileURLToPath(s)
  } catch {
    return s
  }
}

function parse(line: string): Obj | undefined {
  try {
    return obj(JSON.parse(line))
  } catch {
    return undefined
  }
}
