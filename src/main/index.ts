import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import appIcon from '../../resources/icon.ico?asset'
import { API_VERSION } from '../shared/api-version'
import type { AppInfo, AttachResult, ExportResult, ListLogSessionsResult, PreviewResult, SaveResult, SearchResult, SessionUpdate, TestResult } from '../shared/types'
import { resolveCodex } from './sources/codex/codex-launcher'
import { resolveClaude } from './sources/claude/claude-launcher'
import { PI_SESSION_ID } from './sources/logs/pi-format'
import { SessionManager } from './sessions/session-manager'
import { previewRoot, resolvePreviewPath } from './sessions/file-preview'
import { canCopyContent, readCopyContent } from './sessions/file-actions'
import { SettingsStore, validateSettingsInput } from './settings/settings-store'
import { TranslationCoordinator } from './translation/coordinator'
import { chatTranslate, isAllowedBaseUrl } from './translation/provider'
import { Translator } from './translation/translator'
import { TITLE_BAR_HEIGHT, titleBarStyle } from './window-chrome'

let win: BrowserWindow | null = null
let sessions: SessionManager
let appInfo: AppInfo | null = null
let settings: SettingsStore
let coordinator: TranslationCoordinator
const previewedFiles = new Set<string>()

// Neutral sample: must not read like a status report about the user's project.
const TEST_SENTENCE = 'Hello! This is a connection test for the translation service.'

/** Build translators from current settings. The API key stays in this process only (never in CLI env). */
function buildTranslator(): Translator | undefined {
  const v = settings.view()
  if (!v.enabled || !v.baseUrl || !v.model) return undefined
  const cfg = { baseUrl: v.baseUrl, model: v.model, apiKey: settings.apiKey() }
  return new Translator((template, signal) => chatTranslate(cfg, template, signal), `openai-chat\u0000en-zh\u0000${v.baseUrl}\u0000${v.model}`)
}

function applyTranslationSettings(): void {
  coordinator.configure(buildTranslator(), settings.view().enabled ? '翻译服务未配置完整' : '未启用翻译（点击右上角“设置”）')
  sessions.refreshAll()
}

function createWindow(): void {
  // First paint before the renderer reports its theme colours (see window-chrome.ts).
  const isMac = process.platform === 'darwin'
  const [color, symbolColor] = nativeTheme.shouldUseDarkColors ? ['#111318', '#f5f5f7'] : ['#edf0f6', '#1d1d1f']
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 720,
    minHeight: 500,
    title: 'AI Coding Translator',
    // Electron's default File/Edit/View/Window menu is not used by this app: hidden (Alt shows it in development).
    autoHideMenuBar: true,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 18 }, vibrancy: 'under-window' as const, visualEffectState: 'followWindow' as const }
      : { titleBarOverlay: { color, symbolColor, height: TITLE_BAR_HEIGHT } }),
    backgroundColor: color,
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

/** IPC entry check: only our own window may call (PRD §12.1). */
function fromOurWindow(e: IpcMainInvokeEvent): boolean {
  return win !== null && e.sender === win.webContents
}

function emit(u: SessionUpdate): void {
  win?.webContents.send('session:update', u)
}

async function getAppInfo(): Promise<AppInfo> {
  if (!appInfo) {
    const [codex, claude] = await Promise.all([resolveCodex().catch(() => null), resolveClaude().catch(() => null)])
    appInfo = { codex, claude, apiVersion: API_VERSION, appVersion: app.getVersion() }
  }
  return appInfo
}

function registerIpc(): void {
  ipcMain.handle('app:info', (e) => (fromOurWindow(e) ? getAppInfo() : null))

  ipcMain.handle('window:titleBar', (e, style: unknown) => {
    const valid = titleBarStyle(style)
    if (!fromOurWindow(e) || !win || !valid) return
    if (process.platform !== 'darwin' && typeof win.setTitleBarOverlay === 'function') {
      win.setTitleBarOverlay(valid)
    }
    win.setBackgroundColor(valid.color)
  })

  ipcMain.handle('session:close', async (e, sessionId: unknown): Promise<boolean> => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string') return false
    return sessions.close(sessionId)
  })

  ipcMain.handle('session:listLogs', async (e): Promise<ListLogSessionsResult> => {
    if (!fromOurWindow(e)) return { ok: false, error: '拒绝：未授权的调用来源' }
    try {
      return { ok: true, sessions: await sessions.listLogSessions() }
    } catch (err) {
      return { ok: false, error: `无法读取会话记录：${(err as Error).message}` }
    }
  })

  ipcMain.handle('session:attachLog', async (e, agent: unknown, id: unknown): Promise<AttachResult> => {
    if (!fromOurWindow(e)) return { ok: false, error: '拒绝：未授权的调用来源' }
    if ((agent !== 'codex' && agent !== 'claude' && agent !== 'antigravity' && agent !== 'pi') ||
        typeof id !== 'string' || !(agent === 'pi' ? PI_SESSION_ID : /^[0-9a-f-]{8,64}$/i).test(id)) return { ok: false, error: '会话 ID 无效' }
    const r = await sessions.attachLog(agent, id)
    return typeof r === 'string' ? { ok: false, error: r } : { ok: true, session: r }
  })

  ipcMain.handle('session:earlier', async (e, sessionId: unknown): Promise<number> => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string') return -1
    return sessions.loadEarlier(sessionId)
  })

  ipcMain.handle('export:markdown', async (e, sessionId: unknown, title: unknown, markdown: unknown): Promise<ExportResult> => {
    if (!fromOurWindow(e) || !win || typeof sessionId !== 'string' || typeof title !== 'string' || typeof markdown !== 'string') return { ok: false, canceled: false, error: '导出参数无效' }
    if (markdown.length > 20_000_000) return { ok: false, canceled: false, error: '内容过大，无法导出' }
    // The viewer only writes the file the user picks; it never touches the session records.
    const result = await dialog.showSaveDialog(win, { defaultPath: `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'session'}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    try {
      await fs.writeFile(result.filePath, markdown, 'utf8')
      return { ok: true, path: result.filePath }
    } catch (err) {
      return { ok: false, canceled: false, error: `无法写入文件：${(err as Error).message}` }
    }
  })

  ipcMain.handle('search:sessions', async (e, query: unknown): Promise<SearchResult> => {
    if (!fromOurWindow(e) || typeof query !== 'string') return { ok: false, error: '搜索参数无效' }
    try {
      return { ok: true, ...(await sessions.search(query)) }
    } catch (err) {
      return { ok: false, error: `无法搜索会话内容：${(err as Error).message}` }
    }
  })

  ipcMain.handle('session:image', async (e, sessionId: unknown, eventId: unknown, index: unknown): Promise<string | null> => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string' || typeof eventId !== 'string' || !Number.isInteger(index)) return null
    return sessions.promptImage(sessionId, eventId, index as number)
  })

  ipcMain.handle('session:backgroundOutput', (e, sessionId: unknown, taskId: unknown) => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string' || typeof taskId !== 'string') return null
    return sessions.backgroundOutput(sessionId, taskId)
  })

  ipcMain.handle('preview:read', async (e, sessionId: unknown, target: unknown, baseFile: unknown): Promise<PreviewResult> => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string' || typeof target !== 'string' || (baseFile !== undefined && typeof baseFile !== 'string')) return { ok: false, error: '文件参数无效' }
    const base = typeof baseFile === 'string' && previewedFiles.has(baseFile) ? baseFile : undefined
    const project = previewRoot(sessions.projectDirectory(sessionId), target, base)
    if (!project) return { ok: false, error: '会话已关闭' }
    try {
      const file = resolvePreviewPath(project, target, base)
      const stat = await fs.stat(file)
      if (!stat.isFile()) return { ok: false, error: '所选路径不是文件' }
      previewedFiles.add(file)
      const ext = path.extname(file).toLowerCase()
      const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
      if (imageTypes[ext]) return { ok: true, path: file, kind: 'image', text: `data:${imageTypes[ext]};base64,${await fs.readFile(file, 'base64')}` }
      if (ext === '.pdf') return { ok: true, path: file, kind: 'pdf', bytes: await fs.readFile(file) }
      if (ext === '.docx') {
        const mammoth = await import('mammoth')
        const result = await mammoth.convertToHtml({ buffer: await fs.readFile(file) })
        return { ok: true, path: file, kind: 'docx', text: result.value }
      }
      if (ext === '.md' || ext === '.markdown') return { ok: true, path: file, kind: 'markdown', text: await fs.readFile(file, 'utf8') }
      if (['.txt', '.json', '.ts', '.js', '.py', '.css', '.html', '.yaml', '.yml', '.toml', '.log', '.csv'].includes(ext)) return { ok: true, path: file, kind: 'text', text: await fs.readFile(file, 'utf8') }
      return { ok: true, path: file, kind: 'unsupported' }
    } catch (err) {
      return { ok: false, error: `无法读取文件：${(err as Error).message}` }
    }
  })
  ipcMain.handle('preview:open', (e, file: unknown): Promise<string> | string => {
    if (!fromOurWindow(e) || typeof file !== 'string' || !previewedFiles.has(file)) return '文件尚未打开'
    return shell.openPath(file)
  })

  ipcMain.handle('preview:menu', async (e, sessionId: unknown, target: unknown, baseFile: unknown): Promise<string> => {
    if (!fromOurWindow(e) || !win || typeof sessionId !== 'string' || typeof target !== 'string' || (baseFile !== undefined && (typeof baseFile !== 'string' || !previewedFiles.has(baseFile)))) return '文件参数无效'
    const project = previewRoot(sessions.projectDirectory(sessionId), target, baseFile as string | undefined)
    if (!project) return '会话已关闭'
    let file: string
    try {
      file = resolvePreviewPath(project, target, baseFile as string | undefined)
      if (!(await fs.stat(file)).isFile()) return '所选路径不是文件'
    } catch (err) {
      return `无法找到文件：${(err as Error).message}`
    }
    const window = win
    const candidates = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft VS Code', 'Code.exe')].filter((p): p is string => !!p)
    const checked = await Promise.all(candidates.map(async (p) => (await fs.stat(p).catch(() => null))?.isFile() ? p : undefined))
    const vscode = checked.find(Boolean)
    const run = (action: () => Promise<void>): void => { void action().catch((err) => dialog.showErrorBox('文件操作失败', (err as Error).message)) }
    const menu = Menu.buildFromTemplate([
      { label: '打开文件', click: () => run(async () => { const error = await shell.openPath(file); if (error) throw new Error(error) }) },
      { label: '在 VS Code 中打开', enabled: !!vscode, click: () => { if (vscode) { const child = spawn(vscode, [file], { detached: true, stdio: 'ignore', windowsHide: true }); child.on('error', (err) => dialog.showErrorBox('无法打开 VS Code', err.message)); child.unref() } } },
      { label: '选择打开方式…', enabled: process.platform === 'win32', click: () => { const child = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['shell32.dll,OpenAs_RunDLL', file], { detached: true, stdio: 'ignore', windowsHide: true }); child.on('error', (err) => dialog.showErrorBox('无法选择打开方式', err.message)); child.unref() } },
      { type: 'separator' },
      { label: '另存为…', click: () => run(async () => { const result = await dialog.showSaveDialog(window, { defaultPath: path.basename(file) }); if (!result.canceled && result.filePath && path.resolve(result.filePath).toLowerCase() !== file.toLowerCase()) await fs.copyFile(file, result.filePath) }) },
      { label: '复制路径', click: () => clipboard.writeText(file) },
      { label: canCopyContent(file) ? '复制文件内容' : '复制文件内容（此格式不支持）', enabled: canCopyContent(file), click: () => run(async () => clipboard.writeText(await readCopyContent(file))) },
      { label: '在资源管理器中显示', click: () => shell.showItemInFolder(file) }
    ])
    menu.popup({ window })
    return ''
  })

  ipcMain.handle('session:list', (e) => (fromOurWindow(e) ? sessions.list() : []))

  ipcMain.handle('settings:get', (e) => (fromOurWindow(e) ? settings.view() : null))

  ipcMain.handle('settings:save', async (e, raw: unknown): Promise<SaveResult> => {
    if (!fromOurWindow(e)) return { ok: false, error: '拒绝：未授权的调用来源' }
    const input = validateSettingsInput(raw, isAllowedBaseUrl)
    if (typeof input === 'string') return { ok: false, error: input }
    await settings.save(input)
    applyTranslationSettings()
    return { ok: true, settings: settings.view() }
  })

  // Uses the saved settings and a fixed sentence without any project data.
  ipcMain.handle('settings:test', async (e): Promise<TestResult> => {
    if (!fromOurWindow(e)) return { ok: false, error: '拒绝：未授权的调用来源' }
    const v = settings.view()
    if (!v.baseUrl || !v.model) return { ok: false, error: '请先填写并保存服务地址和模型名' }
    const t = new Translator((template, signal) => chatTranslate({ baseUrl: v.baseUrl, model: v.model, apiKey: settings.apiKey() }, template, signal), 'connection-test', { maxRetries: 0 })
    const out = await t.translate(TEST_SENTENCE)
    if (out.kind === 'translated') return { ok: true, sample: TEST_SENTENCE, translated: out.text }
    return { ok: false, error: out.kind === 'failed' || out.kind === 'blocked' ? out.reason : '未得到译文' }
  })

  ipcMain.handle('translation:retry', (e, sessionId: unknown, eventId: unknown) => {
    if (!fromOurWindow(e) || typeof sessionId !== 'string' || typeof eventId !== 'string') return
    coordinator.request(eventId)
    sessions.refreshItem(sessionId, eventId)
  })

  ipcMain.handle('translation:clearCache', (e) => {
    if (!fromOurWindow(e)) return
    coordinator.clearCache()
    sessions.refreshAll()
  })
}

// One settings folder for dev and installed builds (the installed app's product name differs from the
// package name, which would otherwise move userData and lose saved translation settings and the API key).
// An explicit --user-data-dir (used by tests) still wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'ai-coding-translator'))

// Own taskbar identity, so Windows shows this app's icon instead of grouping it with Electron.
app.setAppUserModelId('com.ai-coding-translator.app')

app.whenReady().then(async () => {
  // Installed builds have no menu at all; development keeps it behind Alt for reload / DevTools.
  if (app.isPackaged) Menu.setApplicationMenu(null)
  settings = new SettingsStore(app.getPath('userData'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(data)
  })
  await settings.load()
  coordinator = new TranslationCoordinator((sessionId, eventId) => sessions.refreshItem(sessionId, eventId))
  sessions = new SessionManager(emit, coordinator)
  coordinator.configure(buildTranslator())
  registerIpc()
  createWindow()
})

app.on('window-all-closed', () => app.quit())

let disposed = false
app.on('before-quit', (e) => {
  if (disposed) return
  e.preventDefault()
  disposed = true
  Promise.allSettled([sessions?.dispose()]).then(() => app.quit())
})
