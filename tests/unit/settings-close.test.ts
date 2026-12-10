import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import SettingsDialog from '../../src/renderer/src/components/SettingsDialog.vue'

afterEach(() => vi.unstubAllGlobals())

it('places the settings close button outside the scrolling content', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const html = await renderToString(h(SettingsDialog, { info: null }))
  const shell = html.indexOf('class="settings-shell"')
  const close = html.indexOf('aria-label="关闭"')
  const header = html.indexOf('class="settings-header"')
  const body = html.indexOf('class="settings-main"')
  expect(shell).toBeGreaterThanOrEqual(0)
  expect(header).toBeGreaterThan(shell)
  expect(close).toBeGreaterThan(header)
  expect(close).toBeLessThan(body)
})
