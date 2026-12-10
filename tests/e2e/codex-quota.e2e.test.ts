// Real, read-only: the quota watcher reads the 5-hour and weekly windows from the local App Server.
// Uses no Codex quota (nothing is run). Opt-in: ACT_REAL_CLI=1
import { describe, expect, it } from 'vitest'
import { ensureDaemon } from '../../src/main/sources/codex/app-server-client'
import { resolveCodex } from '../../src/main/sources/codex/codex-launcher'
import { QuotaWatcher } from '../../src/main/sources/codex/quota-watcher'
import type { QuotaView } from '../../src/shared/types'

describe.runIf(process.env.ACT_REAL_CLI === '1')('Codex quota (real, read-only)', () => {
  it('reports a 5-hour and a weekly window with remaining = 100 - used', { timeout: 60_000 }, async () => {
    const cli = (await resolveCodex())!
    await ensureDaemon(cli.path)
    const got = new Promise<QuotaView>((resolve) => {
      const w = new QuotaWatcher(cli.path, 'e2e', (v) => {
        w.stop()
        resolve(v)
      })
      w.start()
    })
    const v = await got
    console.log(JSON.stringify(v.windows.map((w) => [w.label, w.usedPercent, w.remainingPercent])))
    expect(v.windows.map((w) => w.label)).toEqual(['5 小时', '每周'])
    for (const w of v.windows) expect(w.usedPercent + w.remainingPercent).toBe(100)
  })
})
