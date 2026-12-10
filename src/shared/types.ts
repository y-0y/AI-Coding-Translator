// Internal event model (PRD §9). Not an official Claude Code / Codex protocol.

export type Agent = 'claude' | 'codex' | 'antigravity' | 'pi'
export type Source =
  | 'claude-hook'
  | 'claude-transcript'
  | 'codex-app-server'
  | 'codex-hook'
  | 'codex-session-log'
  | 'antigravity-session-db'
  | 'pi-session-log'
  | 'pty-screen'
export type Evidence = 'structured' | 'structured-unversioned' | 'screen-observed' | 'heuristic'
export type Kind =
  | 'turn'
  | 'message'
  | 'tool'
  | 'file-operation'
  | 'command'
  | 'approval'
  | 'question'
  | 'final'
  | 'terminal-text'
  | 'error'
  | 'unknown'
export type Phase = 'requested' | 'started' | 'completed'
export type ExecutionState = 'unknown' | 'running' | 'completed' | 'failed' | 'waiting-user' | 'cancelled'

/** Chinese display text as segments: `code` segments are technical content shown verbatim, `en` are untranslated English quotes. */
export type ZhSegment = { t: 'text' | 'code' | 'en'; v: string }

export interface OperationEvent {
  id: string
  sessionId: string
  sessionGeneration: number
  agent: Agent
  source: Source
  evidence: Evidence
  upstreamId?: string
  parentId?: string
  sequence: number
  revision: number
  observedAt: number
  kind: Kind
  phase?: Phase
  executionState: ExecutionState
  toolName?: string
  /** Technical fields (path, command, pattern, url...) shown verbatim and copyable. */
  technical?: Record<string, string>
  /** Original source text (English or structured call rendering). */
  originalText: string
  /** Tool output in original form (e.g. stdout), display only. */
  output?: string
  outputTruncated?: boolean
  /** Extra note about state, e.g. why a result is unknown. */
  note?: ZhSegment[]
  finalized: boolean
  /** Existed before the user started observing (history loaded on connect): translated on demand, not automatically. */
  history?: boolean
  /** A short progress line the CLI shows between tool steps (Claude Code "updates"), not a full message. */
  progress?: boolean
  /** Pictures attached to a user question (shown locally only; never sent for translation). */
  images?: PromptImage[]
}

/** A picture in a user question: embedded in the session record, or a local file the CLI recorded. */
export interface PromptImage {
  /** data: URL (Claude Code stores pasted images inline). */
  src?: string
  /** Local file path (Codex records the attached file); loaded on demand by the main process. */
  path?: string
}

export type TranslationTier = 'T0' | 'T1' | 'T2'
export type TranslationStatus =
  | 'queued'
  | 'translating'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'not-needed'
  /** History: the user can request it ("翻译" button). */
  | 'on-demand'

export interface TranslationView {
  tier?: TranslationTier
  status: TranslationStatus
  segments?: ZhSegment[]
  reason?: string
}

export interface TimelineItem {
  event: OperationEvent
  translation: TranslationView
  /** For a user turn sent from the composer: the Chinese the user typed (the event holds the English sent). */
  userSource?: string
  /** Translation of a step's short description (e.g. a command's "Run the tests"), when available. */
  descriptionZh?: string
}

export type AgentActivity = 'idle' | 'working' | 'waiting-user' | 'unknown'

export type BackgroundCommandStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown'

export interface BackgroundCommand {
  id: string
  title: string
  command: string
  cwd?: string
  startedAt: number
  endedAt?: number
  status: BackgroundCommandStatus
}

export interface SessionSummary {
  id: string
  agent: Agent
  projectDir: string
  createdAt: number
  generation: number
  /** searching: TUI launched, looking for its thread; joining: thread found, waiting until it can be rejoined;
   *  connected: observing the thread; disconnected: connection to the App Server daemon lost. */
  link: 'searching' | 'joining' | 'connected' | 'disconnected' | 'ended'
  /** Original provider session ID. */
  threadId?: string
  /** The provider's saved conversation title, if recorded. */
  name?: string
  historyError?: string
  activity: AgentActivity
  backgroundCommands?: BackgroundCommand[]
  cliVersion?: string
  /** Turns recorded before the loaded window; the timeline offers to load them on demand. */
  earlierTurns?: number
  origin: 'log'
}

export interface SessionUpdate {
  session: SessionSummary
  items: TimelineItem[]
  removedIds?: string[]
}

export interface AppInfo {
  codex: { path: string; version: string } | null
  claude: { path: string; version: string } | null
  /** API_VERSION of the running main process. */
  apiVersion: number
  /** App version (package.json), shown so the user can tell which build is running. */
  appVersion: string
}

export type AttachResult = { ok: true; session: SessionSummary } | { ok: false; error: string }

/** A recent session found in the CLI's own session files (started by any program). Read-only. */
export interface LogSession {
  agent: Agent
  /** Codex thread id / Claude session id. */
  id: string
  /** The provider's saved conversation title, if recorded. */
  name?: string
  cwd: string
  /** First user prompt. */
  preview: string
  /** Program that started it, as recorded by the CLI (e.g. codex-tui, Codex Desktop, cli, sdk-cli). */
  origin?: string
  /** Last write to the session file (ms). */
  updatedAt: number
  activity?: AgentActivity
}

export type ListLogSessionsResult = { ok: true; sessions: LogSession[] } | { ok: false; error: string }

export interface QuotaWindowView {
  /** e.g. "5 小时", "每周" (derived from the window duration). */
  label: string
  usedPercent: number
  remainingPercent: number
  /** Unix seconds. */
  resetsAt?: number
}

/** Codex usage quota, read from the local App Server; never sent anywhere. */
export interface QuotaView {
  windows: QuotaWindowView[]
  limitReached: boolean
  updatedAt: number
}

/** Translation settings as shown to the renderer. The API key itself is never sent back. */
export interface TranslationSettingsView {
  enabled: boolean
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 or http://localhost:11434/v1 */
  baseUrl: string
  model: string
  hasKey: boolean
  /** encrypted: stored with OS protection; memory: OS protection unavailable, key kept for this run only. */
  keyStorage: 'encrypted' | 'memory'
}

export interface TranslationSettingsInput {
  enabled: boolean
  baseUrl: string
  model: string
  /** undefined = keep the stored key, '' = remove it, otherwise replace it. */
  apiKey?: string
}

export type SaveResult = { ok: true; settings: TranslationSettingsView } | { ok: false; error: string }
export type ExportResult = { ok: true; path: string } | { ok: false; canceled: boolean; error?: string }

/** One match in one conversation (search covers what the timeline shows). */
export interface SearchHit {
  agent: Agent
  /** Provider session ID. */
  id: string
  title: string
  cwd: string
  preview: string
  updatedAt: number
  automated: boolean
  role: 'question' | 'answer' | 'step'
  /** Text around the match, from the same visible text the timeline renders. */
  snippet: string
}
export type SearchResult = { ok: true; hits: SearchHit[]; scanned: number; indexed: number } | { ok: false; error: string }
export type TestResult = { ok: true; sample: string; translated: string } | { ok: false; error: string }

/** API exposed by preload via contextBridge as `window.act`. */
export interface ActApi {
  readBackgroundOutput(sessionId: string, taskId: string): Promise<{ text: string; truncated: boolean } | null>
  /** API_VERSION the preload script was built with. */
  apiVersion: number
  getAppInfo(): Promise<AppInfo>
  setWindowZoom(factor: number): void
  /** Colours (#rrggbb) and height (device-independent px) of the native caption-button overlay. */
  setTitleBar(style: { color: string; symbolColor: string; height: number }): Promise<void>
  readPreview(sessionId: string, target: string, baseFile?: string): Promise<PreviewResult>
  openPreviewFile(file: string): Promise<string>
  showFileMenu(sessionId: string, target: string, baseFile?: string): Promise<string>
  /** Absolute path of a file dragged in from the desktop (empty for content not backed by a file). */
  pathForDroppedFile(file: File): string
  /** Recently updated local conversations, including ones already open in the viewer. */
  listLogSessions(): Promise<ListLogSessionsResult>
  /** Observe one of them read-only. */
  attachLogSession(agent: Agent, id: string): Promise<AttachResult>
  /** Shows the turns recorded before the loaded window; resolves with how many turns are still hidden (-1: unknown session). */
  loadEarlier(sessionId: string): Promise<number>
  /** Writes the conversation as Markdown to a file the user picks in the save dialog. */
  exportMarkdown(sessionId: string, title: string, markdown: string): Promise<ExportResult>
  /** Full-text search over the visible questions, answers and step labels of the recent conversations. */
  searchSessions(query: string): Promise<SearchResult>
  /** A local picture of a user question as a data: URL (null if it no longer exists or is not an image). */
  loadPromptImage(sessionId: string, eventId: string, index: number): Promise<string | null>
  /** Stop observing a session (the Codex window keeps running). */
  closeSession(sessionId: string): Promise<boolean>
  listSessions(): Promise<SessionUpdate[]>
  onSessionUpdate(cb: (u: SessionUpdate) => void): () => void
  getTranslationSettings(): Promise<TranslationSettingsView>
  saveTranslationSettings(input: TranslationSettingsInput): Promise<SaveResult>
  testTranslation(): Promise<TestResult>
  retryTranslation(sessionId: string, eventId: string): Promise<void>
  clearTranslationCache(): Promise<void>
}

export type PreviewResult =
  | { ok: true; path: string; kind: 'markdown' | 'text' | 'pdf' | 'docx' | 'image' | 'unsupported'; text?: string; bytes?: Uint8Array }
  | { ok: false; error: string }
