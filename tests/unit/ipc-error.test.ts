import { describe, expect, it } from 'vitest'
import { describeIpcError } from '../../src/renderer/src/ipc-error'

describe('describeIpcError', () => {
  it('explains the stale main process case (renderer hot-reloaded, main not restarted)', () => {
    // Exact rejection text Electron produces when ipcRenderer.invoke has no handler.
    const e = new Error("Error invoking remote method 'settings:save': Error: No handler registered for 'settings:save'")
    expect(describeIpcError(e)).toContain('重新运行 npm run dev')
  })

  it('passes other errors through', () => {
    expect(describeIpcError(new Error('boom'))).toBe('操作失败：boom')
  })
})

describe('stale preload detection', () => {
  it('explains a missing preload function (window built before the API existed)', () => {
    expect(describeIpcError(new TypeError('window.act.clearTranslationCache is not a function'))).toContain('重新运行 npm run dev')
  })

  it('flags any version mismatch between window, preload and main', async () => {
    const { versionMismatch } = await import('../../src/renderer/src/version-check')
    const { API_VERSION } = await import('../../src/shared/api-version')
    expect(versionMismatch(API_VERSION, API_VERSION)).toBeNull()
    expect(versionMismatch(undefined, API_VERSION)).toContain('npm run dev') // old preload has no apiVersion
    expect(versionMismatch(API_VERSION, undefined)).toContain('npm run dev') // old main returns no apiVersion
  })
})
