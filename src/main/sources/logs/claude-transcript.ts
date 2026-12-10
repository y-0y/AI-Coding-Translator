// Claude Code session transcripts (~/.claude/projects/<dir>/<session>.jsonl) -> the hook payloads
// ClaudeHookMapper already maps, so sessions started by any program (Pebrel, Orca, a plain terminal,
// the Agent SDK) can be observed read-only. Stateful only to pair tool results with their calls.
//
// Privacy: only `user`, `assistant` and the `system/turn_duration` records of the main conversation
// are used. Thinking blocks, sub-agent (sidechain) and meta records, compaction summaries and all
// API / attachment / file-history records are skipped without reading their content. One exception, for
// the background-command panel: a `queue-operation` record whose content is a <task-notification> (a command
// that finished while a turn was running) is read for its task id, status and output file only.
// Not recorded in a transcript: permission prompts while they are open (only the outcome is written).
import { INTERRUPTED, REJECTED } from '../claude/transcript-tail'
import type { BackgroundCommandStatus } from '../../../shared/types'

type Obj = Record<string, unknown>
export type TranscriptAction =
  | { type: 'hook'; payload: Obj }
  | { type: 'rejected'; toolUseId: string }
  | { type: 'interrupted' }
  /** Claude carries on by itself after a background task (no question, so no UserPromptSubmit). */
  | { type: 'resumed'; completion?: BackgroundCompletion }
  /** A question / plan tool is waiting for the user's answer in the terminal. */
  | { type: 'waiting' }
  /** A background command ended while a turn was running (its notice was queued, not written as a user record). */
  | { type: 'background-ended'; completion: BackgroundCompletion }

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

/** Text the TUI itself puts into user records (slash commands, `!` shell, notifications): not a question. */
const NOT_A_PROMPT = /^\s*<(command-name|command-message|command-args|local-command-[a-z]+|task-notification|bash-input|bash-stdout|bash-stderr|system-reminder|user-memory-input)>/

/**
 * A turn Claude Code starts by itself: a background task it launched (command, sub-agent, monitor)
 * finished and its notification is fed back as a `user` record. Not a question of the user, but the
 * session is running from here on. Only the leading tag is looked at.
 */
function taskNotificationText(r: Obj): string | undefined {
  if (r.type !== 'user') return undefined
  const content = obj(r.message).content
  const text = typeof content === 'string' ? content : arr(content).find((b) => b.type === 'text')?.text
  return typeof text === 'string' && /^\s*<task-notification>/.test(text) ? text : undefined
}

export function isTaskNotification(r: Obj): boolean {
  return taskNotificationText(r) !== undefined
}

interface BackgroundCompletion {
  id: string
  status: Exclude<BackgroundCommandStatus, 'running' | 'unknown'>
  outputFile?: string
}

function backgroundCompletion(text: string): BackgroundCompletion | undefined {
  const id = /<task-id>([a-z\d]{1,64})<\/task-id>/i.exec(text)?.[1]
  const status = /<status>(completed|failed|killed)<\/status>/.exec(text)?.[1]
  if (!id || !status) return undefined
  return { id, status: status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'cancelled', outputFile: /<output-file>([^\r\n<]+)<\/output-file>/.exec(text)?.[1] }
}

/**
 * A background command that finished while Claude was mid-turn: Claude Code queues its notice and absorbs it
 * into the running turn, so it is written only as the queue-operation record that enqueued it (verified with
 * Claude Code 2.1.325). Only the notice's task id, status and output file are taken.
 */
function queuedCompletion(r: Obj): BackgroundCompletion | undefined {
  if (r.type !== 'queue-operation' || r.operation !== 'enqueue') return undefined
  const content = str(r.content)
  return content && /^\s*<task-notification>/.test(content) ? backgroundCompletion(content) : undefined
}

/** Tools that do nothing but wait for the user's answer in the terminal: while pending, the user is needed. */
export const WAITING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])

export function parseRecord(line: string): Obj | undefined {
  try {
    const r = obj(JSON.parse(line))
    return r.isSidechain === true || r.isMeta === true || r.isCompactSummary === true ? undefined : r
  } catch {
    return undefined
  }
}

/** The user's question in a `user` record, or undefined (tool results, interrupts, TUI text). */
export function promptOf(r: Obj): string | undefined {
  if (r.type !== 'user') return undefined
  const content = obj(r.message).content
  if (typeof content === 'string') return NOT_A_PROMPT.test(content) || INTERRUPTED.test(content) ? undefined : content
  const blocks = arr(content)
  if (blocks.length === 0 || blocks.some((b) => b.type === 'tool_result')) return undefined
  // Pictures are not text: they are shown as images (promptImagesOf), never as "[image]".
  const text = blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n')
  if (!text && !blocks.some((b) => b.type === 'image')) return undefined
  return INTERRUPTED.test(text) || NOT_A_PROMPT.test(text) ? undefined : text
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** Pictures pasted into a question (Claude stores them inline as base64), as data: URLs. */
export function promptImagesOf(r: Obj): Array<{ src: string }> {
  return arr(obj(r.message).content)
    .filter((b) => b.type === 'image')
    .map((b) => obj(b.source))
    .filter((s) => s.type === 'base64' && IMAGE_TYPES.has(String(s.media_type)) && typeof s.data === 'string')
    .map((s) => ({ src: `data:${String(s.media_type)};base64,${String(s.data)}` }))
}

/**
 * For sessions launched by the app (hooks carry the conversation): what only the transcript has —
 * pictures of a question (matched to the hook's prompt_id) and the visible progress lines.
 */
export type HookSessionExtra =
  | { type: 'images'; promptId: string; images: Array<{ src: string }> }
  | { type: 'progress'; id: string; text: string }
  | { type: 'background'; completion: BackgroundCompletion }
  | { type: 'background-path'; id: string; text: string }

export function hookSessionExtras(line: string): HookSessionExtra[] {
  const r = parseRecord(line)
  if (!r) return []
  const queued = queuedCompletion(r)
  if (queued) return [{ type: 'background', completion: queued }]
  if (r.type === 'user') {
    const notification = taskNotificationText(r)
    if (notification) {
      const completion = backgroundCompletion(notification)
      return completion ? [{ type: 'background', completion }] : []
    }
    const taskId = str(obj(r.toolUseResult).backgroundTaskId)
    if (taskId && /^[a-z\d]{1,64}$/i.test(taskId)) {
      const result = arr(obj(r.message).content).find((block) => block.type === 'tool_result')
      return result ? [{ type: 'background-path', id: taskId, text: resultText(result.content) }] : []
    }
    const images = promptOf(r) !== undefined ? promptImagesOf(r) : []
    return images.length && str(r.promptId) ? [{ type: 'images', promptId: String(r.promptId), images }] : []
  }
  if (r.type !== 'assistant' || r.thinkingDisplay !== 'updates') return []
  const m = obj(r.message)
  return arr(m.content).flatMap((b, i): HookSessionExtra[] =>
    b.type === 'thinking' && str(b.thinking)?.trim() ? [{ type: 'progress', id: `${str(r.uuid) ?? str(m.id)}:${i}`, text: String(b.thinking).trim() }] : []
  )
}

export class TranscriptConverter {
  private tools = new Map<string, { name: string; input: Obj }>()
  private turnOpen = false

  convert(line: string): TranscriptAction[] {
    const r = parseRecord(line)
    if (!r) return []
    const base = { session_id: str(r.sessionId) }
    if (r.type === 'user') return this.onUser(r, base)
    if (r.type === 'assistant') return this.onAssistant(r, base)
    const queued = queuedCompletion(r)
    if (queued) return [{ type: 'background-ended', completion: queued }]
    // Fallback turn end; most turns already ended with the final text (end_turn).
    if (r.type === 'system' && r.subtype === 'turn_duration' && this.turnOpen) return [this.stop(base)]
    return []
  }

  private onUser(r: Obj, base: Obj): TranscriptAction[] {
    const prompt = promptOf(r)
    if (prompt !== undefined) {
      this.turnOpen = true
      // `images` is not a hook field: only the transcript has the pictures.
      return [{ type: 'hook', payload: { ...base, hook_event_name: 'UserPromptSubmit', prompt, prompt_id: str(r.promptId) ?? str(r.uuid), images: promptImagesOf(r) } }]
    }
    const notification = taskNotificationText(r)
    if (notification) {
      this.turnOpen = true // so its end_turn answer / turn_duration ends it
      return [{ type: 'resumed', completion: backgroundCompletion(notification) }]
    }
    const content = obj(r.message).content
    if (typeof content === 'string' && INTERRUPTED.test(content)) {
      this.turnOpen = false
      return [{ type: 'interrupted' }]
    }
    const out: TranscriptAction[] = []
    for (const b of arr(content)) {
      if (b.type === 'text' && INTERRUPTED.test(String(b.text ?? ''))) {
        this.turnOpen = false
        out.push({ type: 'interrupted' })
        continue
      }
      const id = str(b.tool_use_id)
      if (b.type !== 'tool_result' || !id) continue
      const text = resultText(b.content)
      if (b.is_error === true && REJECTED.test(text)) {
        out.push({ type: 'rejected', toolUseId: id })
        continue
      }
      const call = this.tools.get(id) ?? { name: 'unknown', input: {} }
      out.push({
        type: 'hook',
        payload: b.is_error === true
          ? { ...base, hook_event_name: 'PostToolUseFailure', tool_use_id: id, tool_name: call.name, tool_input: call.input, error: text }
          : { ...base, hook_event_name: 'PostToolUse', tool_use_id: id, tool_name: call.name, tool_input: call.input, tool_response: r.toolUseResult ?? text, cwd: r.cwd, background_result_text: text }
      })
    }
    return out
  }

  private onAssistant(r: Obj, base: Obj): TranscriptAction[] {
    const m = obj(r.message)
    const out: TranscriptAction[] = []
    let hasText = false
    // With `thinkingDisplay: "updates"` Claude Code shows the text of thinking blocks in the terminal as
    // short progress lines between tool steps ("Type-check is clean…"): visible output, shown as such.
    // Any other thinking (no such flag, or empty / signature-only blocks) is hidden reasoning: never read.
    const visibleUpdates = r.thinkingDisplay === 'updates'
    arr(m.content).forEach((b, i) => {
      const id = `${str(r.uuid) ?? str(m.id)}:${i}`
      if (b.type === 'text' && str(b.text)) {
        hasText = true
        out.push({ type: 'hook', payload: { ...base, hook_event_name: 'MessageDisplay', message_id: id, index: 0, delta: b.text, final: true } })
      } else if (visibleUpdates && b.type === 'thinking' && str(b.thinking)?.trim()) {
        out.push({ type: 'hook', payload: { ...base, hook_event_name: 'MessageDisplay', message_id: id, index: 0, delta: String(b.thinking).trim(), final: true, progress: true } })
      } else if (b.type === 'tool_use' && str(b.id)) {
        const call = { name: str(b.name) ?? 'unknown', input: obj(b.input) }
        this.tools.set(String(b.id), call)
        out.push({ type: 'hook', payload: { ...base, hook_event_name: 'PreToolUse', tool_use_id: b.id, tool_name: call.name, tool_input: call.input } })
        if (WAITING_TOOLS.has(call.name)) out.push({ type: 'waiting' })
      }
    })
    // Every completed turn ends with a text record whose stop_reason is end_turn (thinking-only
    // records of the same message carry it too, so they must not end the turn).
    if (hasText && m.stop_reason === 'end_turn' && this.turnOpen) out.push(this.stop(base))
    return out
  }

  private stop(base: Obj): TranscriptAction {
    this.turnOpen = false
    return { type: 'hook', payload: { ...base, hook_event_name: 'Stop' } }
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  return arr(content).map((c) => (c.type === 'text' ? String(c.text ?? '') : '')).join('')
}
