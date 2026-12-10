// Keeps the Codex quota view current: full read at start and every REFRESH_MS, merged with the
// sparse `account/rateLimits/updated` notifications Codex sends while it works. Read-only.
import type { QuotaView } from '../../../shared/types'
import { connectAppServer, ensureDaemon, type AppServerClient } from './app-server-client'
import { mergeSnapshot, toQuotaView, type RateLimitSnapshot } from './quota'

const REFRESH_MS = 2 * 60 * 1000
const RECONNECT_MS = 30 * 1000

export class QuotaWatcher {
  view: QuotaView | null = null
  private client?: AppServerClient
  private snapshot?: RateLimitSnapshot
  private allowed: boolean | null | undefined
  private timer?: NodeJS.Timeout
  private stopped = false

  constructor(
    private readonly codexPath: string,
    private readonly appVersion: string,
    private readonly onChange: (v: QuotaView) => void
  ) {}

  start(): void {
    void this.connect(true)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.client?.close()
  }

  private schedule(ms: number, fn: () => void): void {
    if (this.timer) clearTimeout(this.timer)
    if (!this.stopped) this.timer = setTimeout(fn, ms)
  }

  private async connect(prepare = false): Promise<void> {
    let client: AppServerClient
    try {
      if (prepare) await ensureDaemon(this.codexPath)
      client = await connectAppServer(this.codexPath, this.appVersion, { rateLimits: true })
    } catch {
      this.schedule(RECONNECT_MS, () => void this.connect(prepare))
      return
    }
    if (this.stopped) {
      client.close()
      return
    }
    this.client = client
    client.onMessage((m) => {
      if (m.method !== 'account/rateLimits/updated') return
      const update = (m.params as { rateLimits?: RateLimitSnapshot } | undefined)?.rateLimits
      if (update) this.publish(mergeSnapshot(this.snapshot, update))
    })
    client.onClose(() => {
      this.client = undefined
      this.schedule(RECONNECT_MS, () => void this.connect())
    })
    await this.refresh()
  }

  private async refresh(): Promise<void> {
    const client = this.client
    if (!client) return
    const r = await client.request('account/rateLimits/read', {})
    if (client !== this.client) return
    const res = r.result as { rateLimits?: RateLimitSnapshot; ordinaryUsageAllowed?: boolean | null } | undefined
    if (res?.rateLimits) {
      this.allowed = res.ordinaryUsageAllowed
      this.publish(res.rateLimits)
    }
    this.schedule(REFRESH_MS, () => void this.refresh())
  }

  private publish(s: RateLimitSnapshot): void {
    this.snapshot = s
    this.view = toQuotaView(s, this.allowed, Date.now())
    this.onChange(this.view)
  }
}
