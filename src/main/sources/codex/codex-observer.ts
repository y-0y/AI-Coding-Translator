// Finds the App Server thread of a Codex TUI we launched, rejoins it read-only, and maps its events.
// Also follows the TUI when it switches conversations (/new, /resume) — see SPIKE_REPORT S3.
import type { TimelineItem } from '../../../shared/types'
import type { AppServerClient, IncomingMessage } from './app-server-client'
import { CodexMapper } from './codex-mapper'
import { isCandidate, pickThread, type ThreadInfo } from './thread-binding'

const POLL_MS = 1000
const FIRST_PROMPT_POLL_MS = 1000
const RESUME_RETRY_MIN_MS = 300
const RESUME_RETRY_MAX_MS = 5000

export type ObserverLink = 'searching' | 'joining' | 'connected' | 'disconnected'

export interface CodexObserverOptions {
  sessionId: string
  projectDir: string
  /** Unix seconds; threads created before this are never bound automatically at launch. */
  launchedAtSec: number
  /** Thread ids already bound by other sessions. */
  takenThreadIds: () => ReadonlySet<string>
  /** Whether another live session observes the same project dir (disables automatic switching). */
  hasSiblingSession: () => boolean
  onUpdate: (items: TimelineItem[]) => void
}

export interface SwitchSuggestion {
  threadId: string
  preview: string
}

export class CodexObserver {
  readonly mapper: CodexMapper
  link: ObserverLink = 'searching'
  /** Last thread/resume error while joining (diagnostics only). */
  lastJoinError?: string
  historyError?: string
  /**
   * Another conversation in the same project became active or was reloaded (typically /resume in the
   * TUI) while we observe a conversation that already has content. Not followed silently: offered to the user.
   */
  switchSuggestion?: SwitchSuggestion
  private stopped = false
  private boundCreatedAt = 0
  /** Whether the bound conversation has a first prompt (an empty window has nothing to lose by switching). */
  private boundHasPrompt = false
  /** Each join gets a token; a newer join makes older loops exit (no concurrent joins). */
  private joinToken = 0
  /** The bound thread was unloaded by the daemon; resubscribe when it is loaded again. */
  private boundUnloaded = false
  private timers = new Set<NodeJS.Timeout>()

  /** When the user started observing (Unix s): turns that started earlier are history (translated on demand). */
  private readonly observedSinceSec = Math.floor(Date.now() / 1000)

  constructor(
    private readonly client: AppServerClient,
    private readonly opts: CodexObserverOptions
  ) {
    this.mapper = new CodexMapper(opts.sessionId)
    client.onMessage((m) => this.onMessage(m))
    client.onClose(() => {
      this.link = 'disconnected'
      this.stop()
      this.opts.onUpdate([])
    })
  }

  start(): void {
    void this.searchLoop()
  }

  /** Observe a thread the user picked (e.g. a Codex window started before this app run). */
  attach(thread: ThreadInfo): void {
    void this.join(thread)
  }

  /** User accepted the switch suggestion (or picked another thread): re-validate, then follow it. */
  async switchTo(threadId: string): Promise<boolean> {
    const t = await this.readCandidate(threadId)
    if (!t || this.stopped) return false
    void this.join(t)
    return true
  }

  stop(): void {
    this.stopped = true
    this.joinToken++
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
  }

  get threadId(): string | undefined {
    return this.mapper.threadId
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.timers.delete(t)
        resolve()
      }, ms)
      this.timers.add(t)
    })
  }

  private async searchLoop(): Promise<void> {
    while (!this.stopped && this.link === 'searching') {
      const thread = await this.findThread()
      if (thread && this.link === 'searching') {
        await this.join(thread)
        return
      }
      await this.sleep(POLL_MS)
    }
  }

  private async findThread(): Promise<ThreadInfo | undefined> {
    const loaded = await this.client.request('thread/loaded/list', {})
    const ids = (loaded.result as { data?: string[] } | undefined)?.data ?? []
    const taken = this.opts.takenThreadIds()
    const infos: ThreadInfo[] = []
    for (const id of ids) {
      if (taken.has(id)) continue
      const r = await this.client.request('thread/read', { threadId: id })
      const t = (r.result as { thread?: ThreadInfo } | undefined)?.thread
      if (t) infos.push(t)
    }
    return pickThread(infos, this.opts.projectDir, this.opts.launchedAtSec, taken)
  }

  /** A user conversation in our project that no other session observes (any creation time). */
  private async readCandidate(threadId: string): Promise<ThreadInfo | undefined> {
    const r = await this.client.request('thread/read', { threadId })
    const t = (r.result as { thread?: ThreadInfo } | undefined)?.thread
    return t && isCandidate(t, this.opts.projectDir, 0, this.opts.takenThreadIds()) ? t : undefined
  }

  /** Bind, wait for the first prompt, subscribe, load history. A newer join cancels this one. */
  private async join(thread: ThreadInfo): Promise<void> {
    const token = ++this.joinToken
    const current = (): boolean => !this.stopped && token === this.joinToken
    this.link = 'joining'
    this.historyError = undefined
    this.switchSuggestion = undefined
    this.boundUnloaded = false
    this.boundHasPrompt = !!thread.preview
    this.boundCreatedAt = Number(thread.createdAt)
    // Notifications may arrive before the resume response; accept this thread before subscribing.
    this.opts.onUpdate(this.mapper.bind(thread.id))

    // Wait read-only until the thread has its first prompt: before that Codex has no rollout and
    // thread/resume can only fail. A failed read falls through to the resume attempts.
    while (current() && !this.boundHasPrompt) {
      const r = await this.client.request('thread/read', { threadId: thread.id })
      const t = (r.result as { thread?: ThreadInfo } | undefined)?.thread
      if (!t || t.preview || t.status?.type === 'active') {
        this.boundHasPrompt = true
        break
      }
      await this.sleep(FIRST_PROMPT_POLL_MS)
    }
    if (!current()) return
    if (!(await this.subscribe(thread.id, current))) return
    this.link = 'connected'
    this.opts.onUpdate([])
    await this.loadHistory(thread.id, current)
  }

  /** thread/resume without overrides (never changes model, sandbox or approvals), with back-off. */
  private async subscribe(threadId: string, current: () => boolean): Promise<boolean> {
    let delay = RESUME_RETRY_MIN_MS
    while (current()) {
      const r = await this.client.request('thread/resume', { threadId, excludeTurns: true })
      if (!current()) return false
      if (!r.error) {
        const status = (r.result as { thread?: { status?: unknown } } | undefined)?.thread?.status
        if (this.mapper.activity === 'unknown') this.mapper.handle({ method: 'thread/status/changed', params: { threadId, status } })
        return true
      }
      this.lastJoinError = r.error.message
      await this.sleep(delay)
      delay = Math.min(RESUME_RETRY_MAX_MS, delay * 2)
    }
    return false
  }

  /** A short task may finish before we subscribe. Read only this bound thread's persisted turns. */
  private async loadHistory(threadId: string, current: () => boolean): Promise<void> {
    let cursor: string | undefined
    do {
      const r = await this.client.request('thread/turns/list', {
        threadId, itemsView: 'full', sortDirection: 'asc', limit: 50, ...(cursor ? { cursor } : {})
      })
      if (!current() || this.threadId !== threadId) return
      if (r.error) {
        this.historyError = `未能补齐连接前的消息：${r.error.message}`
        this.opts.onUpdate([])
        return
      }
      const page = r.result as { data: Array<Record<string, unknown>>; nextCursor: string | null }
      const items = this.mapper.hydrateTurns(page.data, this.observedSinceSec)
      if (items.length > 0) this.opts.onUpdate(items)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
  }

  private onMessage(m: IncomingMessage): void {
    if (m.method === 'thread/started') return this.onThreadStarted(m)
    if (m.method === 'thread/status/changed') this.onStatus(m)
    const activity = this.mapper.activity
    const items = this.mapper.handle(m)
    if (items.length > 0) this.boundHasPrompt ||= items.some((i) => i.event.kind === 'turn')
    if (items.length > 0 || activity !== this.mapper.activity) this.opts.onUpdate(items)
  }

  private onStatus(m: IncomingMessage): void {
    const p = (m.params ?? {}) as { threadId?: string; status?: { type?: string } }
    const type = p.status?.type
    if (!p.threadId || !type) return
    if (p.threadId === this.threadId) {
      // The daemon unloaded our thread (e.g. it was resumed elsewhere): the subscription is gone.
      if (type === 'notLoaded') this.boundUnloaded = true
      else if (this.boundUnloaded && this.link === 'connected') void this.resubscribe(p.threadId)
      return
    }
    if (type === 'active' || type === 'notLoaded') void this.onOtherThreadActivity(p.threadId)
  }

  /** Same thread, new subscription; history fills anything missed (known items are skipped). */
  private async resubscribe(threadId: string): Promise<void> {
    this.boundUnloaded = false
    const token = this.joinToken
    const current = (): boolean => !this.stopped && token === this.joinToken && this.threadId === threadId
    if (await this.subscribe(threadId, current)) await this.loadHistory(threadId, current)
  }

  /**
   * Another conversation in our project became active / was reloaded. If the bound conversation is
   * still empty, the TUI almost certainly switched to it (/resume): follow. Otherwise only suggest.
   */
  private async onOtherThreadActivity(threadId: string): Promise<void> {
    if (this.stopped || this.link === 'searching' || this.link === 'disconnected') return
    if (this.switchSuggestion?.threadId === threadId) return
    const t = await this.readCandidate(threadId)
    if (!t || this.stopped || threadId === this.threadId) return
    if (!this.boundHasPrompt && !this.opts.hasSiblingSession()) {
      void this.join(t)
      return
    }
    this.switchSuggestion = { threadId, preview: t.preview ?? '' }
    this.opts.onUpdate([])
  }

  /** `/new` in the TUI starts a new thread in the same cwd: follow it unless that would be ambiguous. */
  private onThreadStarted(m: IncomingMessage): void {
    if (this.stopped || this.link === 'searching' || this.link === 'disconnected' || this.opts.hasSiblingSession()) return
    const t = (m.params as { thread?: ThreadInfo } | undefined)?.thread
    if (!t || t.id === this.threadId || !isCandidate(t, this.opts.projectDir, this.boundCreatedAt + 1, this.opts.takenThreadIds())) return
    void this.join(t)
  }
}
