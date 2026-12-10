import { expect, it, vi } from 'vitest'
import { connectAppServer, ensureDaemon } from '../../src/main/sources/codex/app-server-client'
import { QuotaWatcher } from '../../src/main/sources/codex/quota-watcher'

vi.mock('../../src/main/sources/codex/app-server-client', () => ({
  connectAppServer: vi.fn(),
  ensureDaemon: vi.fn()
}))

it('starts the local service before the first quota read', async () => {
  let running = false
  vi.mocked(ensureDaemon).mockImplementation(async () => { running = true })
  const request = vi.fn().mockResolvedValue({
    id: 1,
    result: { rateLimits: { primary: { usedPercent: 29, windowDurationMins: 300, resetsAt: null } } }
  })
  vi.mocked(connectAppServer).mockImplementation(async () => {
    if (!running) throw new Error('daemon not running')
    return { request, onMessage: vi.fn(), onClose: vi.fn(), close: vi.fn() }
  })
  const onChange = vi.fn()
  const watcher = new QuotaWatcher('codex.exe', 'test', onChange)
  try {
    watcher.start()
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(ensureDaemon).toHaveBeenCalledWith('codex.exe')
    expect(request).toHaveBeenCalledWith('account/rateLimits/read', {})
    expect(watcher.view?.windows[0]).toMatchObject({ label: '5 小时', usedPercent: 29, remainingPercent: 71 })
  } finally {
    watcher.stop()
  }
})
