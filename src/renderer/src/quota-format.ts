import type { QuotaWindowView } from '../../shared/types'

export type QuotaMode = 'remaining' | 'used'

/** "今天 05:37", "明天 05:37", or "11月6日 05:37". */
export function formatReset(resetsAtSec: number | undefined, now: Date = new Date()): string {
  if (!resetsAtSec) return '未知'
  const d = new Date(resetsAtSec * 1000)
  const hm = d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diffDays = Math.round((day(d) - day(now)) / 86_400_000)
  if (diffDays === 0) return `今天 ${hm}`
  if (diffDays === 1) return `明天 ${hm}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}

export function shownPercent(w: QuotaWindowView, mode: QuotaMode): number {
  return mode === 'remaining' ? w.remainingPercent : w.usedPercent
}

/** Colour by what is left, whatever the display mode. */
export function quotaTone(w: QuotaWindowView, limitReached: boolean): 'ok' | 'warning' | 'destructive' {
  if (limitReached || w.remainingPercent < 5) return 'destructive'
  if (w.remainingPercent < 20) return 'warning'
  return 'ok'
}
