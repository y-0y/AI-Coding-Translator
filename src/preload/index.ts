import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import { API_VERSION } from '../shared/api-version'
import type { ActApi, SessionUpdate } from '../shared/types'

const api: ActApi = {
  apiVersion: API_VERSION,
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  readBackgroundOutput: (sessionId, taskId) => ipcRenderer.invoke('session:backgroundOutput', sessionId, taskId),
  setWindowZoom: (factor) => webFrame.setZoomFactor(factor),
  setTitleBar: (style) => ipcRenderer.invoke('window:titleBar', style),
  readPreview: (sessionId, target, baseFile) => ipcRenderer.invoke('preview:read', sessionId, target, baseFile),
  openPreviewFile: (file) => ipcRenderer.invoke('preview:open', file),
  showFileMenu: (sessionId, target, baseFile) => ipcRenderer.invoke('preview:menu', sessionId, target, baseFile),
  pathForDroppedFile: (file) => webUtils.getPathForFile(file),
  listLogSessions: () => ipcRenderer.invoke('session:listLogs'),
  attachLogSession: (agent, id) => ipcRenderer.invoke('session:attachLog', agent, id),
  loadEarlier: (sessionId) => ipcRenderer.invoke('session:earlier', sessionId),
  exportMarkdown: (sessionId, title, markdown) => ipcRenderer.invoke('export:markdown', sessionId, title, markdown),
  searchSessions: (query) => ipcRenderer.invoke('search:sessions', query),
  loadPromptImage: (sessionId, eventId, index) => ipcRenderer.invoke('session:image', sessionId, eventId, index),
  closeSession: (sessionId) => ipcRenderer.invoke('session:close', sessionId),
  listSessions: () => ipcRenderer.invoke('session:list'),
  getTranslationSettings: () => ipcRenderer.invoke('settings:get'),
  saveTranslationSettings: (input) => ipcRenderer.invoke('settings:save', input),
  testTranslation: () => ipcRenderer.invoke('settings:test'),
  retryTranslation: (sessionId, eventId) => ipcRenderer.invoke('translation:retry', sessionId, eventId),
  clearTranslationCache: () => ipcRenderer.invoke('translation:clearCache'),
  onSessionUpdate: (cb) => {
    const listener = (_: unknown, u: SessionUpdate): void => cb(u)
    ipcRenderer.on('session:update', listener)
    return () => ipcRenderer.removeListener('session:update', listener)
  }
}

contextBridge.exposeInMainWorld('act', api)
