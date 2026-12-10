// Codex usage quota (5-hour and weekly windows) from the App Server's read-only
// `account/rateLimits/read` and the sparse `account/rateLimits/updated` notification.
import type { QuotaView, QuotaWindowView } from '../../../shared/types'

export interface RateLimitWindow {
  usedPercent: number
  windowDurationMins: number | null
  resetsAt: number | null
}

export interface RateLimitSnapshot {
  limitId?: string | null
  primary?: RateLimitWindow | null
  secondary?: RateLimitWindow | null
  rateLimitReachedType?: string | null
}

/** Label by duration, not by position: Codex reports 300 min (5 h) and 10080 min (weekly). */
export function windowLabel(mins: number | null): string {
  if (mins === 300) return '5 小时'
  if (mins === 10080) return '每周'
  if (mins == null) return '额度'
  if (mins % 1440 === 0) return `${mins / 1440} 天`
  if (mins % 60 === 0) return `${mins / 60} 小时`
  return `${mins} 分钟`
}

const clampPercent = (n: number): number => Math.min(100, Math.max(0, Math.round(n)))

export function quotaWindows(s: RateLimitSnapshot | null | undefined): QuotaWindowView[] {
  if (!s) return []
  return [s.primary, s.secondary]
    .filter((w): w is RateLimitWindow => !!w && typeof w.usedPercent === 'number')
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity))
    .map((w) => {
      const used = clampPercent(w.usedPercent)
      return { label: windowLabel(w.windowDurationMins), usedPercent: used, remainingPercent: 100 - used, resetsAt: w.resetsAt ?? undefined }
    })
}

/** The notification is sparse: only non-null values replace what the last full read returned. */
export function mergeSnapshot(prev: RateLimitSnapshot | undefined, update: RateLimitSnapshot): RateLimitSnapshot {
  return {
    limitId: update.limitId ?? prev?.limitId,
    primary: update.primary ?? prev?.primary,
    secondary: update.secondary ?? prev?.secondary,
    rateLimitReachedType: update.rateLimitReachedType ?? prev?.rateLimitReachedType
  }
}

export function toQuotaView(s: RateLimitSnapshot | undefined, ordinaryUsageAllowed: boolean | null | undefined, now: number): QuotaView {
  return {
    windows: quotaWindows(s),
    limitReached: !!s?.rateLimitReachedType || ordinaryUsageAllowed === false,
    updatedAt: now
  }
}
