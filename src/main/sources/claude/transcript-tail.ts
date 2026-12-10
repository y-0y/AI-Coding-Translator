// Claude Code sends NO hook when the user denies a permission prompt or interrupts (Esc) in the TUI
// (verified interactively, Claude Code 2.1.318). The session transcript records it immediately, so
// the transcript (`transcript_path` from the hook payloads) is followed for exactly these signals.
// Privacy: only `user` records are parsed, and only tool_result errors and interrupt markers are used;
// assistant text, thinking and raw API records are never read into the app.
export type TranscriptSignal =
  | { type: 'rejected'; toolUseId: string }
  | { type: 'interrupted' }

/** Tool result text when the user denied the call in the TUI. */
export const REJECTED = /^The user doesn't want to proceed with this tool use/
/** User text block written when the user interrupted the turn (Esc, or "No" on a prompt). */
export const INTERRUPTED = /^\[Request interrupted by user/

export function parseTranscriptLine(line: string): TranscriptSignal[] {
  let r: { type?: string; message?: { content?: unknown } }
  try {
    r = JSON.parse(line)
  } catch {
    return []
  }
  if (r.type !== 'user' || !Array.isArray(r.message?.content)) return []
  const out: TranscriptSignal[] = []
  for (const b of r.message!.content as Array<Record<string, unknown>>) {
    if (b.type === 'tool_result' && b.is_error === true && typeof b.tool_use_id === 'string') {
      const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c) => (c as { text?: string }).text ?? '').join('') : ''
      if (REJECTED.test(text)) out.push({ type: 'rejected', toolUseId: b.tool_use_id })
    } else if (b.type === 'text' && typeof b.text === 'string' && INTERRUPTED.test(b.text)) {
      out.push({ type: 'interrupted' })
    }
  }
  return out
}
