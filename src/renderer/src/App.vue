<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { ArrowDown, Asterisk, Check, Download, Ellipsis, History, House, EyeOff, IdCard, PanelLeft, Inbox, Lock, LoaderCircle, Search, Settings, ShieldAlert, SquareTerminal, TriangleAlert, X } from 'lucide-vue-next'
import type { Agent, AppInfo, LogSession, PreviewResult, SearchHit, SessionSummary, SessionUpdate, TimelineItem, TranslationSettingsView } from '../../shared/types'
import { isAutomated } from '../../shared/session-filter'
import { searchExcerpt, searchRole } from '../../shared/session-search'
import BackgroundCommandsDialog from './components/BackgroundCommandsDialog.vue'
import OverviewPane from './components/OverviewPane.vue'
import DropOverlay from './components/DropOverlay.vue'
import FilePreview from './components/FilePreview.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import Sidebar from './components/Sidebar.vue'
import ShortcutsDialog from './components/ShortcutsDialog.vue'
import SearchDialog from './components/SearchDialog.vue'
import StepGroup from './components/StepGroup.vue'
import TimelineCard from './components/TimelineCard.vue'
import TurnNav, { type TurnEntry } from './components/TurnNav.vue'
import { groupSteps, withoutImageMarkers } from './step-groups'
import { versionMismatch } from './version-check'
import { applyTextSize, loadTextSize } from './display-prefs'
import { loadLanguage, saveLanguage, type Language } from './language-pref'
import { isTypingTarget, neighbourIndex } from './shortcuts'
import { sessionMarkdown } from './session-export'
import { localName } from './session-names'
import { loadWindowZoom, ZOOM_KEY, zoomStep } from './wheel-zoom'
import { setTitleBarZoom } from './title-bar'
import { AGENT_NAMES, groupByProject, groupByTime, isEntryBusy, matchesEntry, recentSessions, type RecentEntry } from './welcome'
import { PROVIDER_ICONS } from './provider-icons'
import { describeIpcError } from './ipc-error'

applyTextSize(loadTextSize())
let windowZoom = loadWindowZoom(localStorage.getItem(ZOOM_KEY))
window.act.setWindowZoom(windowZoom)
setTitleBarZoom(windowZoom)
let wheelDelta = 0
let lastWheel = 0
function onZoomWheel(event: WheelEvent): void {
  if (!event.ctrlKey || !event.deltaY) return
  event.preventDefault()
  const now = Date.now()
  if (now - lastWheel > 300 || Math.sign(event.deltaY) !== Math.sign(wheelDelta)) wheelDelta = 0
  lastWheel = now
  wheelDelta += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1)
  if (Math.abs(wheelDelta) < 100) return
  windowZoom = zoomStep(wheelDelta, windowZoom)
  wheelDelta = 0
  window.act.setWindowZoom(windowZoom)
  setTitleBarZoom(windowZoom)
  localStorage.setItem(ZOOM_KEY, String(windowZoom))
}

interface SessionView {
  session: SessionSummary
  items: Map<string, TimelineItem>
  /** When each item was first seen (observedAt changes on every revision). */
  firstSeen: Map<string, number>
}

const info = ref<AppInfo | null>(null)
const error = ref<string>('')
const sessions = reactive(new Map<string, SessionView>())
const activeId = ref<string>('')
const followLive = ref(true)
const timelineEl = ref<HTMLElement | null>(null)
const previewVisible = ref(false)
const previewLoading = ref(false)
const previewResult = ref<PreviewResult | null>(null)
let previewRequest = 0
let previewTarget = ''
let previewBase: string | undefined

async function openFile(target: string, baseFile?: string): Promise<void> {
  const sessionId = activeId.value
  const request = ++previewRequest
  previewTarget = target
  previewBase = baseFile
  previewVisible.value = true
  previewLoading.value = true
  previewResult.value = null
  try {
    const result = await window.act.readPreview(sessionId, target, baseFile)
    if (request === previewRequest) previewResult.value = result
  } catch (error) {
    if (request === previewRequest) previewResult.value = { ok: false, error: String(error) }
  } finally {
    if (request === previewRequest) previewLoading.value = false
  }
}

function closePreview(): void {
  previewRequest++
  previewVisible.value = false
}
/** Files dragged in from the desktop open in the preview panel (only the first one: the panel shows one file). */
function openDropped(paths: string[]): void {
  if (paths.length) void openFile(paths[0])
  else error.value = '只能预览本机磁盘上的文件'
}
async function fileMenu(target: string, baseFile?: string): Promise<void> {
  const message = await window.act.showFileMenu(activeId.value, target, baseFile)
  if (message) error.value = message
}
const scrollPositions = new Map<string, { top: number; item?: string; offset: number }>()

const active = computed(() => sessions.get(activeId.value))
const activeItems = computed(() =>
  active.value ? [...active.value.items.values()].sort((a, b) => a.event.sequence - b.event.sequence) : []
)
const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

const sourceFilter = ref<Agent | null>(null)
const onlyActive = ref(false)
const GROUP_MODE_KEY = 'act.homeGroupMode'
const groupMode = ref<'time' | 'project'>(localStorage.getItem(GROUP_MODE_KEY) === 'project' ? 'project' : 'time')
watch(groupMode, (mode) => localStorage.setItem(GROUP_MODE_KEY, mode))
const projectFilter = ref('')
const sidebar = ref<InstanceType<typeof Sidebar> | null>(null)
const showShortcuts = ref(false)
const showSearch = ref(false)
const sessionHeading = ref<HTMLHeadingElement | null>(null)
const activeAgentName = computed(() => active.value ? AGENT_NAMES[active.value.session.agent] : '')
let openRequest = 0

function showConversations(filter: Agent | null): void {
  openRequest++
  openingRecent.value = ''
  sourceFilter.value = filter
  selectId('')
}

const LINK: Record<string, { label: string; tone: string }> = {
  searching: { label: '正在查找会话', tone: 'info pulse' },
  joining: { label: '正在读取会话记录', tone: 'warning' },
  connected: { label: '正在跟随会话记录', tone: 'success' },
  disconnected: { label: '连接已断开', tone: 'destructive' },
  ended: { label: '会话已结束', tone: 'secondary' }
}

/** Sessions the user closed: late updates already in flight must not bring them back. */
const closedIds = new Set<string>()

function apply(u: SessionUpdate): void {
  if (closedIds.has(u.session.id)) return
  let view = sessions.get(u.session.id)
  if (!view) {
    view = { session: u.session, items: new Map(), firstSeen: new Map() }
    sessions.set(u.session.id, view)
  }
  view.session = u.session
  for (const id of u.removedIds ?? []) {
    view.items.delete(id)
    view.firstSeen.delete(id)
  }
  for (const item of u.items) {
    const prev = view.items.get(item.event.id)
    // I5: never let an older revision overwrite a newer one.
    if (!prev || prev.event.revision <= item.event.revision) view.items.set(item.event.id, item)
    if (!prev) view.firstSeen.set(item.event.id, item.event.observedAt)
  }
  if (u.session.id === activeId.value && followLive.value) nextTick(scrollToBottom)
}

function scrollToBottom(): void {
  const el = timelineEl.value
  if (el) el.scrollTop = el.scrollHeight
}

function nearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 40
}

const blocks = computed(() => groupSteps(activeItems.value))

/** Plain one-paragraph preview of a message: translation when there is one, Markdown symbols removed. */
function previewOf(i: TimelineItem): string {
  const t = i.translation
  const text = t.status === 'success' && t.tier !== 'T0' ? (t.segments ?? []).map((s) => s.v).join('') : i.event.originalText
  const plain = text.replace(/[#*`>_|]/g, '').replace(/\s+/g, ' ').trim()
  return plain.length > 160 ? `${plain.slice(0, 160)}…` : plain
}

/** Question index: the user's questions, each with the start of its answer (the final answer if there is one). */
const turns = computed<TurnEntry[]>(() => {
  const out: Array<TurnEntry & { hasFinal: boolean }> = []
  for (const i of activeItems.value) {
    const e = i.event
    if (e.kind === 'turn' && e.upstreamId && (e.originalText || e.images?.length)) {
      const title = withoutImageMarkers(i.userSource ?? e.originalText).split(/\r?\n/).find((l) => l.trim())?.trim() || '（图片）'
      out.push({ id: e.id, title, preview: '', hasFinal: false })
      continue
    }
    const cur = out[out.length - 1]
    if (!cur || cur.hasFinal || (e.kind !== 'final' && (e.kind !== 'message' || e.progress))) continue
    cur.preview = previewOf(i)
    cur.hasFinal = e.kind === 'final'
  }
  return out.map(({ id, title, preview }) => ({ id, title, preview }))
})
const currentTurn = ref('')
function updateCurrentTurn(): void {
  const el = timelineEl.value
  if (!el) return
  const top = el.getBoundingClientRect().top + 60
  const rows = el.querySelectorAll<HTMLElement>('[data-turn]')
  let current = rows[0]
  for (const row of rows) {
    if (row.getBoundingClientRect().top > top) break
    current = row
  }
  currentTurn.value = current?.dataset.turn ?? ''
}
function jumpToTurn(id: string): void {
  timelineEl.value?.querySelector(`[data-turn="${id}"]`)?.scrollIntoView({ block: 'start' })
  followLive.value = false
}

function onScroll(): void {
  const el = timelineEl.value
  if (el) followLive.value = nearBottom(el)
  updateCurrentTurn()
}

function backToLive(): void {
  followLive.value = true
  nextTick(scrollToBottom)
}

const language = ref<Language>(loadLanguage())
watch(language, (mode) => saveLanguage(mode))
const languages = { zh: '中文', bilingual: '双语', original: '原文' } as const

function select(session: SessionSummary): void {
  if (!sessions.has(session.id)) apply({ session, items: [] })
  if (sessions.has(session.id)) selectId(session.id)
}

function selectId(id: string): void {
  const previousId = activeId.value
  if (id === previousId) return
  const previousKey = activeKey.value
  compactSidebarOpen.value = false
  closePreview()
  const el = timelineEl.value
  if (previousId && el) {
    if (followLive.value && nearBottom(el)) {
      scrollPositions.delete(previousId)
    } else {
      const top = el.getBoundingClientRect().top
      const anchor = [...el.querySelectorAll<HTMLElement>('[data-timeline-item]')].find((row) => row.getBoundingClientRect().bottom > top)
      scrollPositions.set(previousId, {
        top: el.scrollTop,
        item: anchor?.dataset.timelineItem,
        offset: anchor ? anchor.getBoundingClientRect().top - top : 0
      })
    }
  }
  activeId.value = id
  const saved = scrollPositions.get(id)
  followLive.value = !saved
  void nextTick(() => {
    if (activeId.value !== id) return
    if (!id) {
      sidebar.value?.focusEntry(previousKey)
      return
    }
    sessionHeading.value?.focus({ preventScroll: true })
    const current = timelineEl.value
    if (!current) return
    if (saved) {
      const anchor = saved.item ? current.querySelector(`[data-timeline-item="${CSS.escape(saved.item)}"]`) : null
      current.scrollTop = anchor ? current.scrollTop + anchor.getBoundingClientRect().top - current.getBoundingClientRect().top - saved.offset : saved.top
    } else {
      scrollToBottom()
    }
    updateCurrentTurn()
  })
}

const showSettings = ref(false)

const recentLogs = ref<LogSession[]>([])
let latestLogSnapshot = ''
const loadingConversations = ref(true)
const conversationError = ref('')
const showAutomated = ref(localStorage.getItem('act.showAutomated') === '1')
watch(showAutomated, (show) => localStorage.setItem('act.showAutomated', show ? '1' : '0'))
const query = ref('')
const viewByKey = computed(() => new Map([...sessions.values()].map((view) => [`${view.session.agent}:${view.session.threadId}`, view])))
const openKeys = computed(() => new Set(viewByKey.value.keys()))
const activeKey = computed(() => active.value ? `${active.value.session.agent}:${active.value.session.threadId}` : '')
const mergedLogs = computed<LogSession[]>(() => {
  const logs = new Map(recentLogs.value.map((entry) => [`${entry.agent}:${entry.id}`, { ...entry, name: localName(entry.agent, entry.id) ?? entry.name }]))
  for (const [key, view] of viewByKey.value) {
    const session = view.session
    const log = logs.get(key)
    if (!session.threadId) continue
    logs.set(key, {
      agent: session.agent,
      id: session.threadId,
      cwd: session.projectDir,
      preview: log?.preview || firstQuestion(view) || '',
      name: sessionName(view) ?? log?.name,
      updatedAt: log?.updatedAt ?? session.createdAt,
      origin: log?.origin,
      activity: session.link === 'joining' ? log?.activity : session.activity
    })
  }
  return [...logs.values()]
})
const automatedCount = computed(() =>
  mergedLogs.value.filter((entry) => (!sourceFilter.value || entry.agent === sourceFilter.value) && isAutomated(entry)).length
)
const homeEntries = computed(() => recentSessions(mergedLogs.value, showAutomated.value))
/** The list the sidebar shows: source filter, then the search text and the project filter. */
const scoped = computed(() => (sourceFilter.value ? homeEntries.value.filter((entry) => entry.agent === sourceFilter.value) : homeEntries.value))
const projects = computed(() => {
  const map = new Map<string, { key: string; label: string; latest: number }>()
  for (const entry of scoped.value) {
    if (!entry.cwd) continue
    const key = entry.cwd.toLowerCase()
    const known = map.get(key)
    if (known) known.latest = Math.max(known.latest, entry.at)
    else map.set(key, { key, label: entry.folder || entry.cwd, latest: entry.at })
  }
  return [...map.values()].sort((a, b) => b.latest - a.latest).map(({ key, label }) => ({ key, label }))
})
watch(projects, (available) => {
  if (projectFilter.value && !available.some((project) => project.key === projectFilter.value)) projectFilter.value = ''
})
const matching = computed(() =>
  scoped.value.filter((entry) =>
    (groupMode.value === 'time' || !projectFilter.value || entry.cwd.toLowerCase() === projectFilter.value) &&
    matchesEntry(entry, query.value)
  )
)
const visibleEntries = computed(() => (onlyActive.value ? matching.value.filter(isEntryBusy) : matching.value))
const groups = computed(() => (groupMode.value === 'project' ? groupByProject(visibleEntries.value) : groupByTime(visibleEntries.value, listNow.value)))
const busyEntries = computed(() => scoped.value.filter(isEntryBusy))
const sourceCounts = computed<Record<'all' | Agent, number>>(() => {
  const counts: Record<'all' | Agent, number> = { all: homeEntries.value.length, codex: 0, claude: 0, antigravity: 0, pi: 0 }
  for (const entry of homeEntries.value) counts[entry.agent]++
  return counts
})
const providerActivity = computed<Record<Agent, 'waiting-user' | 'working' | null>>(() => {
  const result: Record<Agent, 'waiting-user' | 'working' | null> = { codex: null, claude: null, antigravity: null, pi: null }
  for (const entry of homeEntries.value) {
    if (entry.activity === 'waiting-user') result[entry.agent] = 'waiting-user'
    else if (entry.activity === 'working' && result[entry.agent] !== 'waiting-user') result[entry.agent] = 'working'
  }
  return result
})

const translation = ref<TranslationSettingsView | null>(null)
const translationUnconfigured = computed(() => {
  const settings = translation.value
  return settings !== null && (!settings.enabled || !settings.baseUrl || !settings.model)
})
const translationSettingsButton = ref<HTMLButtonElement | null>(null)

const translationLabel = computed(() => {
  const t = translation.value
  if (!t) return '正在读取…'
  if (translationUnconfigured.value) return '还未设置，点击配置'
  try {
    return `${new URL(t.baseUrl).host} · ${t.model}`
  } catch {
    return t.model
  }
})
const refreshingConversations = ref(false)
async function loadConversations(): Promise<void> {
  if (refreshingConversations.value) return
  refreshingConversations.value = true
  try {
    const result = await window.act.listLogSessions()
    if (result.ok) {
      const snapshot = JSON.stringify(result.sessions)
      if (snapshot !== latestLogSnapshot) {
        latestLogSnapshot = snapshot
        recentLogs.value = result.sessions
      }
      conversationError.value = ''
    } else {
      conversationError.value = result.error
    }
  } catch (err) {
    conversationError.value = describeIpcError(err)
  } finally {
    refreshingConversations.value = false
    loadingConversations.value = false
  }
}
watch(showSettings, async (open) => {
  if (open) return
  const settings = await window.act.getTranslationSettings().catch(() => null)
  if (!settings) return
  const button = translationSettingsButton.value
  translation.value = settings
  if (button === document.activeElement) {
    await nextTick()
    if (!translationSettingsButton.value && !showSettings.value) sessionHeading.value?.focus({ preventScroll: true })
  }
}, { immediate: true })
let conversationTimer: ReturnType<typeof setInterval> | undefined
const openingRecent = ref('')
async function openRecent(entry: Pick<RecentEntry, 'key' | 'agent' | 'id'>): Promise<number | undefined> {
  if (openingRecent.value === entry.key) return
  const request = ++openRequest
  const existing = viewByKey.value.get(entry.key)
  if (existing) {
    openingRecent.value = ''
    selectId(existing.session.id)
    return request
  }
  openingRecent.value = entry.key
  error.value = ''
  try {
    const result = await window.act.attachLogSession(entry.agent, entry.id)
    if (request !== openRequest) return
    if (result.ok) {
      select(result.session)
      return request
    }
    error.value = result.error
  } catch (err) {
    if (request === openRequest) error.value = describeIpcError(err)
  } finally {
    if (request === openRequest) openingRecent.value = ''
  }
}

const showBackgroundCommands = ref(false)
const backgroundCommands = computed(() => [...(active.value?.session.backgroundCommands ?? [])].reverse())
const runningBackground = computed(() => backgroundCommands.value.filter((command) => command.status === 'running').length)
watch(activeId, () => { showBackgroundCommands.value = false })
const modalOpen = computed(() => showSettings.value || showShortcuts.value || showSearch.value || (showBackgroundCommands.value && backgroundCommands.value.length > 0))
let dialogOpener: HTMLElement | null = null
watch(modalOpen, async (open) => {
  if (open) {
    dialogOpener = document.activeElement as HTMLElement | null
  } else {
    await nextTick()
    if (!modalOpen.value && document.activeElement === document.body) dialogOpener?.focus({ preventScroll: true })
  }
})
/** Sidebar collapsed (remembered). */
const sidebarOpen = ref(localStorage.getItem('act.sidebar') !== 'closed')
const compactSidebarQuery = window.matchMedia('(max-width: 740px)')
const compactLayout = ref(compactSidebarQuery.matches)
const compactSidebarOpen = ref(false)
const sidebarVisible = computed(() => compactLayout.value ? compactSidebarOpen.value : sidebarOpen.value)
const sidebarWasOpened = ref(sidebarVisible.value)
watch(sidebarVisible, (visible) => { if (visible) sidebarWasOpened.value = true })
const sidebarToggle = ref<HTMLButtonElement | null>(null)
const sidebarWidth = ref(Number(localStorage.getItem('act.sidebarWidth')) || 264)
const previewWidth = ref(Number(localStorage.getItem('act.previewWidth')) || Math.min(560, (window.innerWidth - sidebarWidth.value) * 0.48))
const workspaceEl = ref<HTMLElement | null>(null)
const resizing = ref<'sidebar' | 'preview' | null>(null)
let resizeStart = 0
let resizeStartWidth = 0

function setPanelWidth(panel: 'sidebar' | 'preview', value: number): void {
  const available = workspaceEl.value?.clientWidth ?? 0
  if (panel === 'sidebar') {
    const reserved = previewVisible.value && window.innerWidth > 900 ? 620 : 380
    sidebarWidth.value = Math.round(Math.max(180, Math.min(value, 480, window.innerWidth - reserved - 48)))
  } else {
    const max = window.innerWidth > 900 ? available - 320 : available
    previewWidth.value = Math.round(Math.max(Math.min(300, available), Math.min(value, max)))
  }
  if (followLive.value) void nextTick(scrollToBottom)
}

function startResize(panel: 'sidebar' | 'preview', event: PointerEvent): void {
  if (event.button !== 0) return
  const handle = event.currentTarget as HTMLElement
  resizing.value = panel
  resizeStart = event.clientX
  resizeStartWidth = panel === 'sidebar'
    ? (workspaceEl.value?.previousElementSibling?.getBoundingClientRect().width ?? sidebarWidth.value)
    : handle.parentElement!.getBoundingClientRect().width
  handle.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function moveResize(event: PointerEvent): void {
  if (!resizing.value) return
  const delta = event.clientX - resizeStart
  setPanelWidth(resizing.value, resizeStartWidth + (resizing.value === 'sidebar' ? delta : -delta))
}

function finishResize(): void {
  if (!resizing.value) return
  const width = resizing.value === 'sidebar' ? sidebarWidth.value : previewWidth.value
  localStorage.setItem(resizing.value === 'sidebar' ? 'act.sidebarWidth' : 'act.previewWidth', String(width))
  resizing.value = null
}

function resizeKey(panel: 'sidebar' | 'preview', event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const delta = event.key === 'ArrowRight' ? 16 : -16
  const current = panel === 'sidebar'
    ? (workspaceEl.value?.previousElementSibling?.getBoundingClientRect().width ?? sidebarWidth.value)
    : (workspaceEl.value?.querySelector('.preview-container')?.getBoundingClientRect().width ?? previewWidth.value)
  setPanelWidth(panel, current + (panel === 'sidebar' ? delta : -delta))
  localStorage.setItem(panel === 'sidebar' ? 'act.sidebarWidth' : 'act.previewWidth', String(panel === 'sidebar' ? sidebarWidth.value : previewWidth.value))
}

function toggleSidebar(): void {
  if (compactLayout.value) {
    compactSidebarOpen.value = !compactSidebarOpen.value
    return
  }
  sidebarOpen.value = !sidebarOpen.value
  localStorage.setItem('act.sidebar', sidebarOpen.value ? 'open' : 'closed')
  if (followLive.value) void nextTick(scrollToBottom)
}

function closeCompactSidebar(event: KeyboardEvent): void {
  if (!compactSidebarOpen.value) return
  event.stopPropagation()
  compactSidebarOpen.value = false
  sidebarToggle.value?.focus()
}

function onCompactLayoutChange(event: MediaQueryListEvent): void {
  compactLayout.value = event.matches
  compactSidebarOpen.value = false
  if (followLive.value) void nextTick(scrollToBottom)
}
const staleWarning = ref<string | null>(null)
const retry = (eventId: string): Promise<void> => window.act.retryTranslation(activeId.value, eventId)

/** Older turns are prepended, so the reading position stays on the same message. */
const loadingEarlier = ref(false)
const earlierAnchor = ref<{ id: string; offset: number; at: number } | null>(null)

/** The update arrives through the session channel, so the anchor is applied when the rows are in the DOM. */
watch(() => activeItems.value.length, async (length, previous) => {
  const anchor = earlierAnchor.value
  if (!anchor || length <= previous || Date.now() - anchor.at > 5000) return
  earlierAnchor.value = null
  await nextTick()
  // Rows above can still grow (pictures, formulas, fonts), so re-align a few times; stop as soon as the user scrolls.
  let applied = -1
  for (const wait of [0, 0, 120]) {
    await new Promise<void>((resolve) => (wait ? setTimeout(resolve, wait) : requestAnimationFrame(() => resolve())))
    const el = timelineEl.value
    const row = el?.querySelector<HTMLElement>(`[data-timeline-item="${CSS.escape(anchor.id)}"]`)
    if (!el || !row || (applied >= 0 && Math.abs(el.scrollTop - applied) > 1)) return
    const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
    if (Math.abs(delta) > 0.5) el.scrollTop += delta
    applied = el.scrollTop
  }
})
watch(activeId, () => { earlierAnchor.value = null })

async function loadEarlier(): Promise<void> {
  const id = activeId.value
  const el = timelineEl.value
  if (!id || !el || loadingEarlier.value) return
  loadingEarlier.value = true
  followLive.value = false
  // Anchor on the first visible row: the heights of the new rows are not final at insertion time.
  const top = el.getBoundingClientRect().top
  const anchor = [...el.querySelectorAll<HTMLElement>('[data-timeline-item]')].find((row) => row.getBoundingClientRect().bottom > top)
  if (anchor?.dataset.timelineItem) {
    earlierAnchor.value = { id: anchor.dataset.timelineItem, offset: anchor.getBoundingClientRect().top - top, at: Date.now() }
  }
  try {
    const remaining = await window.act.loadEarlier(id)
    if (active.value?.session.id === id && remaining >= 0) active.value.session.earlierTurns = remaining
  } finally {
    loadingEarlier.value = false
  }
}

/** Ctrl+K and / focus the session search, wherever the user is. */function focusSearch(): void {
  if (!sidebarVisible.value) toggleSidebar()
  void nextTick(() => sidebar.value?.focusSearch())
}

/** Ctrl+Up/Down walks the same list the sidebar shows, without going back to the overview. */
function switchRelative(step: 1 | -1): void {
  const index = visibleEntries.value.findIndex((entry) => entry.key === activeKey.value)
  const next = neighbourIndex(index, step, visibleEntries.value.length)
  if (next >= 0) void openRecent(visibleEntries.value[next])
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return
  if (modalOpen.value) {
    if (showShortcuts.value && event.key === '?' && !event.repeat) showShortcuts.value = false
    return
  }
  const command = event.ctrlKey || event.metaKey
  if (command && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    focusSearch()
    return
  }
  if (command && event.shiftKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    showSearch.value = true
    return
  }
  if (isTypingTarget(event.target)) return
  if (event.key === '/') {
    event.preventDefault()
    focusSearch()
    return
  }
  if (event.key === '?' && !event.repeat) {
    event.preventDefault()
    showShortcuts.value = true
    return
  }
  if (event.key === 'Escape' && (previewVisible.value || active.value)) {
    event.preventDefault()
    if (previewVisible.value) closePreview()
    else showConversations(sourceFilter.value)
    return
  }
  if (!active.value) return
  if (command && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    switchRelative(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (command && event.key.toLowerCase() === 'e') {
    event.preventDefault()
    void saveMarkdown()
  }
}

/** Opens a search hit and scrolls to the message that holds the text, loading earlier turns when needed. */
const highlightTarget = ref('')
async function openHit({ hit, query }: { hit: SearchHit; query: string }): Promise<void> {
  showSearch.value = false
  const key = `${hit.agent}:${hit.id}`
  const request = await openRecent({ key, agent: hit.agent, id: hit.id })
  if (request === undefined) return
  const stillSelected = () => request === openRequest && activeKey.value === key
  const needle = query.toLowerCase()
  // Right after attaching, the record is still being read.
  for (let i = 0; i < 80 && stillSelected() && (active.value?.session.link === 'joining' || !activeItems.value.length); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  for (let round = 0; round < 30 && stillSelected(); round++) {
    const item = activeItems.value.find(({ event }) =>
      !event.progress && searchRole(event.kind) === hit.role && searchExcerpt(event.originalText, needle) === hit.snippet
    )
    if (item) {
      const group = blocks.value.find((block) => block.kind === 'steps' && block.items.some((member) => member.event.id === item.event.id))
      const target = group && group.kind === 'steps' ? `g-${group.id}` : item.event.id
      highlightTarget.value = target
      followLive.value = false
      await nextTick()
      if (stillSelected()) timelineEl.value?.querySelector(`[data-timeline-item="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'center' })
      setTimeout(() => { if (highlightTarget.value === target) highlightTarget.value = '' }, 4000)
      return
    }
    if (!active.value?.session.earlierTurns) break
    await window.act.loadEarlier(activeId.value)
    await nextTick()
  }
  if (stillSelected()) error.value = '这个会话里已经找不到对应内容（原客户端可能改写了记录）'
}

async function closeSession(id: string): Promise<void> {
  if (activeId.value === id) selectId('')
  closedIds.add(id)
  sessions.delete(id)
  scrollPositions.delete(id)
  await window.act.closeSession(id).catch(() => false)
}

/** First question of a session (what the user typed, if sent from the composer). */
function firstQuestion(v: SessionView): string | undefined {
  const first = [...v.items.values()].sort((a, b) => a.event.sequence - b.event.sequence).find((i) => i.event.kind === 'turn' && i.event.upstreamId && i.event.originalText)
  return first ? withoutImageMarkers(first.userSource ?? first.event.originalText) || '（图片）' : undefined
}
const sessionName = (v: SessionView): string | undefined => v.session.name ?? localName(v.session.agent, v.session.threadId)
const statusLabel = computed(() => {
  const s = active.value?.session
  if (!s) return ''
  return LINK[s.link].label
})
const activeTitle = computed(() => (active.value ? (sessionName(active.value) ?? firstQuestion(active.value) ?? (folderName(active.value.session.projectDir) || activeAgentName.value)) : ''))

/** "正在工作…（33 秒）" while a turn runs. */
const now = ref(Date.now())
// List timestamps have minute precision. The live turn timer still uses seconds.
const listNow = computed((previous?: number) => {
  const timestamp = now.value
  return previous !== undefined && Math.floor(previous / 60_000) === Math.floor(timestamp / 60_000) ? previous : timestamp
})
let tick: ReturnType<typeof setInterval> | undefined
const working = computed(() => {
  const v = active.value
  if (!v || v.session.link !== 'connected') return null
  if (v.session.activity === 'waiting-user') return { waiting: true, text: `等待你在 ${activeAgentName.value} 窗口中操作` }
  if (v.session.activity !== 'working') return null
  const turn = [...activeItems.value].reverse().find((i) => i.event.kind === 'turn' && i.event.upstreamId)
  const since = turn ? v.firstSeen.get(turn.event.id) : undefined
  const sec = since ? Math.max(0, Math.round((now.value - since) / 1000)) : undefined
  const elapsed = sec === undefined ? '' : sec < 60 ? `（${sec} 秒）` : `（${Math.floor(sec / 60)} 分 ${sec % 60} 秒）`
  return { waiting: false, text: `正在工作…${elapsed}` }
})

/** The ID is not shown in the toolbar, so the button confirms the copy for a moment. */
const threadCopied = ref(false)
const sessionActions = ref<HTMLDetailsElement | null>(null)
let threadCopiedTimer: ReturnType<typeof setTimeout> | undefined
function closeSessionActions(restoreFocus = false): void {
  if (!sessionActions.value?.open) return
  sessionActions.value.open = false
  if (restoreFocus) sessionActions.value.querySelector('summary')?.focus()
}
async function copyThread(id: string): Promise<void> {
  await navigator.clipboard.writeText(id)
  threadCopied.value = true
  clearTimeout(threadCopiedTimer)
  threadCopiedTimer = setTimeout(() => (threadCopied.value = false), 1500)
}

/** Export: the original text of the visible conversation, without tool output or pictures. */
const exportNote = ref('')
let exportNoteTimer: ReturnType<typeof setTimeout> | undefined
function showExportNote(text: string): void {
  exportNote.value = text
  clearTimeout(exportNoteTimer)
  exportNoteTimer = setTimeout(() => (exportNote.value = ''), 4000)
}
function markdownOfActive(): string {
  return sessionMarkdown({ title: activeTitle.value, agent: activeAgentName.value, projectDir: active.value?.session.projectDir, exportedAt: Date.now() }, activeItems.value)
}
async function copyMarkdown(): Promise<void> {
  try {
    await navigator.clipboard.writeText(markdownOfActive())
    showExportNote('已复制为 Markdown')
  } catch {
    error.value = '无法写入剪贴板：请先点一下窗口再试'
  }
}
async function saveMarkdown(): Promise<void> {
  const result = await window.act.exportMarkdown(activeId.value, activeTitle.value, markdownOfActive())
  if (result.ok) showExportNote(`已导出到 ${result.path}`)
  else if (!result.canceled) error.value = result.error ?? '导出失败'
}

let unsubscribe: (() => void) | undefined
onMounted(async () => {
  window.addEventListener('wheel', onZoomWheel, { passive: false })
  window.addEventListener('keydown', onGlobalKeydown)
  compactSidebarQuery.addEventListener('change', onCompactLayoutChange)
  unsubscribe = window.act.onSessionUpdate(apply)
  tick = setInterval(() => (now.value = Date.now()), 1000)
  void loadConversations()
  conversationTimer = setInterval(() => void loadConversations(), 3000)
  info.value = await window.act.getAppInfo()
  staleWarning.value = versionMismatch(window.act.apiVersion, info.value?.apiVersion)
  for (const u of await window.act.listSessions()) apply(u)
})
onUnmounted(() => {
  window.removeEventListener('wheel', onZoomWheel)
  window.removeEventListener('keydown', onGlobalKeydown)
  compactSidebarQuery.removeEventListener('change', onCompactLayoutChange)
  unsubscribe?.()
  clearInterval(tick)
  clearInterval(conversationTimer)
})
</script>

<template>
  <div class="app" :class="{ 'sidebar-closed': !sidebarVisible, 'compact-sidebar': compactLayout, 'preview-open': previewVisible, resizing: !!resizing }" :style="{ '--sidebar-width': `${sidebarWidth}px`, '--preview-width': `${previewWidth}px` }">
    <nav class="icon-rail" aria-label="工作区导航" :inert="modalOpen">
      <div class="rail-group">
        <button type="button" class="rail-button" :class="{ active: !active && !sourceFilter }" :aria-current="!active && !sourceFilter ? 'page' : undefined" aria-label="全部会话" title="全部会话" @click="showConversations(null)"><House /></button>
        <button type="button" class="rail-button rail-search" aria-label="全文搜索" aria-haspopup="dialog" aria-keyshortcuts="Control+Shift+F" title="全文搜索（Ctrl+Shift+F）" @click="showSearch = true">
          <Search aria-hidden="true" /><span>全文</span>
        </button>
        <button v-for="(icon, provider) in PROVIDER_ICONS" :key="provider" type="button" class="rail-button" :class="[provider, { active: provider === (active?.session.agent ?? sourceFilter) }]" :aria-current="provider === (active?.session.agent ?? sourceFilter) ? 'page' : undefined" :aria-label="AGENT_NAMES[provider]" :title="AGENT_NAMES[provider]" @click="showConversations(provider)">
          <img class="provider-icon" :data-agent="provider" :src="icon" alt="" />
          <span v-if="providerActivity[provider]" class="rail-badge-dot" :class="{ waiting: providerActivity[provider] === 'waiting-user' }" aria-hidden="true" />
        </button>
        <span class="rail-divider" />
        <button ref="sidebarToggle" type="button" class="rail-button rail-sidebar" :aria-expanded="sidebarVisible" aria-controls="session-sidebar" aria-label="切换会话列表" title="切换会话列表" @click="toggleSidebar"><PanelLeft /></button>
      </div>
      <button type="button" class="rail-button" aria-label="设置" title="设置" @click="showSettings = true"><Settings /></button>
    </nav>
    <div id="session-sidebar" class="sidebar-wrap" :inert="!sidebarVisible || modalOpen" :aria-hidden="!sidebarVisible" @keydown.esc="closeCompactSidebar">
      <Sidebar
        v-if="sidebarVisible || (!compactLayout && sidebarWasOpened)"
        v-show="sidebarVisible"
        ref="sidebar"
        :groups="groups"
        :active-key="activeKey"
        :open-keys="openKeys"
        :opening-key="openingRecent"
        :query="query"
        :group-mode="groupMode"
        :only-active="onlyActive"
        :show-automated="showAutomated"
        :automated-count="automatedCount"
        :projects="projects"
        :project-filter="projectFilter"
        :now="listNow"
        @open="openRecent"
        @update:query="query = $event"
        @update:group-mode="groupMode = $event"
        @update:only-active="onlyActive = $event"
        @update:show-automated="showAutomated = $event"
        @update:project-filter="projectFilter = $event"
      />
    </div>

    <div ref="workspaceEl" class="workspace" :inert="modalOpen">
    <div v-if="sidebarVisible && !compactLayout" class="resize-handle sidebar-resize" :class="{ active: resizing === 'sidebar' }" role="separator" tabindex="0" aria-label="调整会话栏宽度" aria-orientation="vertical" :aria-valuenow="sidebarWidth" @pointerdown="startResize('sidebar', $event)" @pointermove="moveResize" @pointerup="finishResize" @pointercancel="finishResize" @keydown="resizeKey('sidebar', $event)" />
    <div class="app-main">
      <header class="main-head" :class="{ 'session-head': active }">
        <div v-if="!active" class="head-info">
          <div class="head-title-row">
            <span class="head-project">会话浏览</span>
            <template v-if="sourceFilter">
              <span class="head-separator" aria-hidden="true">/</span>
              <span class="head-title">{{ AGENT_NAMES[sourceFilter] }}</span>
            </template>
            <span class="head-tag" title="只读跟随本机会话记录"><Lock aria-hidden="true" />只读</span>
          </div>
        </div>
        <template v-else-if="active">
          <div class="head-info">
            <div class="head-title-row">
              <span class="head-project" :title="active.session.projectDir">{{ folderName(active.session.projectDir) || activeAgentName }}</span>
              <span class="head-separator" aria-hidden="true">/</span>
              <h1 ref="sessionHeading" class="head-title" tabindex="-1" :title="activeTitle">{{ activeTitle }}</h1>
              <span class="head-tag" title="只读跟随本机会话记录"><Lock aria-hidden="true" />只读</span>
            </div>
          </div>
          <div class="head-actions">
            <div class="segmented language-mode" role="group" aria-label="会话语言">
              <button v-for="(label, mode) in languages" :key="mode" type="button" :class="{ active: language === mode }" :aria-pressed="language === mode" @click="language = mode">{{ label }}</button>
            </div>
            <TurnNav :turns="turns" :current="currentTurn" @jump="jumpToTurn" />
            <button type="button" class="btn btn-ghost btn-sm btn-icon session-action" title="导出为 Markdown（Ctrl+E）" aria-label="导出为 Markdown" @click="saveMarkdown"><Download /></button>
            <button v-if="active.session.threadId" type="button" class="btn btn-ghost btn-sm btn-icon session-action" :title="threadCopied ? '已复制会话 ID' : `复制${activeAgentName}会话 ID：${active.session.threadId}`" aria-label="复制会话 ID" @click="copyThread(active.session.threadId)"><Check v-if="threadCopied" /><IdCard v-else /></button>
            <button type="button" class="btn btn-ghost btn-sm btn-icon session-action" title="停止观察（原会话不受影响，可在左侧再次打开）" aria-label="停止观察" @click="closeSession(active.session.id)"><EyeOff /></button>
            <details ref="sessionActions" class="session-actions turn-directory" @keydown.esc.stop="closeSessionActions(true)" @focusout="!sessionActions?.contains($event.relatedTarget as Node | null) && closeSessionActions()">
              <summary class="btn btn-ghost btn-sm btn-icon" aria-label="更多会话操作" :title="threadCopied ? '已复制会话 ID' : '更多会话操作'"><Check v-if="threadCopied" /><Ellipsis v-else /></summary>
              <div class="turn-menu">
                <button type="button" @click="copyMarkdown(); closeSessionActions(true)">复制为 Markdown</button>
                <button type="button" @click="saveMarkdown(); closeSessionActions(true)">导出为 Markdown…</button>
                <button v-if="active.session.threadId" type="button" @click="copyThread(active.session.threadId); closeSessionActions(true)">复制会话 ID</button>
                <button type="button" @click="closeSession(active.session.id)">停止观察</button>
              </div>
            </details>
          </div>
          <div v-if="translationUnconfigured" class="translation-notice">
            <span>翻译未配置 · 当前显示原文</span>
            <button ref="translationSettingsButton" type="button" class="btn btn-outline btn-sm" @click="showSettings = true">配置翻译</button>
          </div>
          <div v-if="exportNote" class="translation-notice" role="status"><span>{{ exportNote }}</span></div>
        </template>
      </header>

      <div v-if="staleWarning" class="alert banner"><TriangleAlert />{{ staleWarning }}</div>
      <div v-if="error" class="alert destructive alert-inline">
        <TriangleAlert /><span class="grow">{{ error }}</span>
        <button type="button" class="btn btn-ghost btn-xs btn-icon" aria-label="关闭" @click="error = ''"><X /></button>
      </div>

      <div class="workspace-content">
      <OverviewPane
        v-if="!active"
        :entries="busyEntries"
        :counts="sourceCounts"
        :source-filter="sourceFilter"
        :loading="loadingConversations"
        :refreshing="refreshingConversations"
        :error="conversationError"
        :now="listNow"
        @open="openRecent"
        @update:source-filter="showConversations"
        @refresh="loadConversations"
      />

      <div v-else class="main-surface">
      <div v-if="active?.session.historyError" class="alert destructive alert-inline"><TriangleAlert />{{ active.session.historyError }}</div>

      <div class="timeline-pane">
      <main ref="timelineEl" class="timeline" @scroll="onScroll">
        <div class="timeline-inner">
          <div v-if="active && active.session.earlierTurns" class="tl-earlier">
            <button type="button" class="btn btn-outline btn-sm" :disabled="loadingEarlier" @click="loadEarlier">
              <History aria-hidden="true" />{{ loadingEarlier ? '正在读取…' : `加载更早的对话（还有 ${active.session.earlierTurns} 轮提问）` }}
            </button>
            <span class="muted">更早的内容保存在本机记录里，按需读取，不自动翻译。</span>
          </div>
          <div v-if="active && activeItems.length === 0" class="empty">
            <span class="empty-icon">
              <LoaderCircle v-if="active.session.link === 'joining'" class="spin" />
              <Inbox v-else />
            </span>
            <h3 v-if="active.session.link === 'joining'">正在读取会话记录</h3>
            <h3 v-else-if="active.session.link === 'disconnected'">无法读取会话记录</h3>
            <template v-else>
              <h3>还没有对话记录</h3>
              <p>{{ activeAgentName }} 保存新记录后，这里会自动更新。</p>
            </template>
          </div>
          <template v-for="b in blocks" :key="b.kind === 'steps' ? `g-${b.id}` : b.item.event.id">
            <StepGroup v-if="b.kind === 'steps'" :data-timeline-item="`g-${b.id}`" :class="{ 'search-flash': highlightTarget === `g-${b.id}` }" :items="b.items" :label="b.label" />
            <TimelineCard v-else :data-timeline-item="b.item.event.id" :class="{ 'search-flash': highlightTarget === b.item.event.id }" :item="b.item" :language="language" @retry="retry" @open-file="openFile" @file-menu="fileMenu" />
          </template>
          <div v-if="working" class="tl-working" :class="{ waiting: working.waiting }">
            <ShieldAlert v-if="working.waiting" /><Asterisk v-else class="spin-slow" />{{ working.text }}
          </div>
        </div>
      </main>
      <button v-if="active && !followLive" type="button" class="btn btn-primary btn-sm live" @click="backToLive"><ArrowDown />返回实时位置</button>
      </div>

      <div v-if="backgroundCommands.length" class="bg-command-bar">
        <button type="button" class="btn btn-outline btn-sm" @click="showBackgroundCommands = true">
          <SquareTerminal /><span v-if="runningBackground" class="bg-status-dot" data-status="running" />
          {{ runningBackground ? `${runningBackground} 个后台命令正在运行` : '后台命令' }}
        </button>
      </div>

      </div>
      </div>
    </div>
    <div v-if="previewVisible" class="preview-container">
      <div class="resize-handle preview-resize" :class="{ active: resizing === 'preview' }" role="separator" tabindex="0" aria-label="调整文件预览宽度" aria-orientation="vertical" :aria-valuenow="previewWidth" @pointerdown="startResize('preview', $event)" @pointermove="moveResize" @pointerup="finishResize" @pointercancel="finishResize" @keydown="resizeKey('preview', $event)" />
      <FilePreview :session-id="activeId" :result="previewResult" :loading="previewLoading" @close="closePreview" @refresh="openFile(previewTarget, previewBase)" @open-file="openFile" @file-menu="fileMenu" />
    </div>
    </div>

    <DropOverlay @drop="openDropped" />
    <SettingsDialog v-if="showSettings" :info="info" @close="showSettings = false" />
    <ShortcutsDialog v-if="showShortcuts" @close="showShortcuts = false" />
    <SearchDialog v-if="showSearch" @close="showSearch = false" @open="openHit" />
    <BackgroundCommandsDialog v-if="showBackgroundCommands && active && backgroundCommands.length" :key="activeId" :session-id="activeId" :project-dir="active.session.projectDir" :commands="backgroundCommands" :now="now" @close="showBackgroundCommands = false" />
    <footer class="status-bar" aria-label="工作区状态" :inert="modalOpen">
      <span v-if="active" class="head-status" :class="LINK[active.session.link].tone"><span class="dot" />{{ activeAgentName }} · {{ statusLabel }}</span>
      <button v-if="!active || !translationUnconfigured" type="button" class="status-translation" :title="translationLabel" @click="showSettings = true">{{ translationLabel }}</button>
    </footer>
  </div>
</template>
