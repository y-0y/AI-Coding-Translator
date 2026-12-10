// One Claude Code session launched by the app: receives its http hook payloads and maps them.
// Same surface the session manager uses for Codex observers (link, threadId, mapper, stop).
// Denials and interrupts in the TUI produce no hook, so the session transcript is followed for them,
// and for what hooks do not carry: pictures of a question and the visible progress lines.
import type { SessionSummary, TimelineItem } from '../../../shared/types'
import { ClaudeHookMapper } from './claude-mapper'
import { hookSessionExtras, type HookSessionExtra } from '../logs/claude-transcript'
import { JsonlTail } from '../logs/jsonl-tail'
import { parseTranscriptLine, type TranscriptSignal } from './transcript-tail'

export class ClaudeSource {
  readonly agent = 'claude' as const
  /** joining: launched, no hook event yet (no task submitted); connected: receiving; ended: SessionEnd. */
  link: SessionSummary['link'] = 'joining'
  readonly mapper: ClaudeHookMapper
  // Codex-only features: never set for Claude.
  readonly historyError = undefined
  readonly switchSuggestion = undefined
  private stopped = false
  private readonly tail: JsonlTail
  /** True while the existing content of a newly followed transcript is read (only pictures are taken from it). */
  private replaying = false

  constructor(
    sessionId: string,
    private readonly onUpdate: (items: TimelineItem[]) => void
  ) {
    this.mapper = new ClaudeHookMapper(sessionId)
    this.tail = new JsonlTail((lines) => this.onLines(lines))
  }

  get threadId(): string | undefined {
    return this.mapper.claudeSession
  }

  handle(payload: unknown): void {
    if (this.stopped) return
    const transcript = (payload as { transcript_path?: unknown } | null)?.transcript_path
    if (typeof transcript === 'string' && transcript && transcript !== this.transcript) {
      // New file (first question, /clear, /resume): read from the start so the first question's pictures
      // are found; from that existing content only pictures are used (old denials / interrupts are ignored).
      this.transcript = transcript
      this.replaying = true
      void this.tail.follow(transcript, true).finally(() => (this.replaying = false))
    }
    this.apply(() => this.mapper.handle(payload))
  }

  stop(): void {
    this.stopped = true
    this.tail.stop()
  }

  private transcript?: string

  private onLines(lines: string[]): void {
    if (this.stopped) return
    for (const line of lines) {
      for (const x of hookSessionExtras(line)) if (!this.replaying || x.type === 'images') this.onExtra(x)
      if (!this.replaying) parseTranscriptLine(line).forEach((s) => this.onTranscript(s))
    }
  }

  private onExtra(x: HookSessionExtra): void {
    if (x.type === 'background-path') {
      this.mapper.rememberBackgroundFile(x.id, x.text)
      return
    }
    if (x.type === 'background') {
      if (this.mapper.finishBackground(x.completion.id, x.completion.status, x.completion.outputFile)) this.onUpdate([])
      return
    }
    this.apply(() =>
      x.type === 'images'
        ? this.mapper.attachImages(x.promptId, x.images)
        : this.mapper.handle({ hook_event_name: 'MessageDisplay', message_id: x.id, index: 0, delta: x.text, final: true, progress: true })
    )
  }

  private onTranscript(s: TranscriptSignal): void {
    if (this.stopped) return
    this.apply(() => (s.type === 'rejected' ? this.mapper.rejectTool(s.toolUseId) : this.mapper.interrupt()))
  }

  private apply(run: () => TimelineItem[]): void {
    const activity = this.mapper.activity
    const items = run()
    const link = this.mapper.ended ? 'ended' : this.mapper.connected ? 'connected' : this.link
    const changed = link !== this.link || activity !== this.mapper.activity
    this.link = link
    if (items.length > 0 || changed) this.onUpdate(items)
  }
}
