import { describe, expect, it } from 'vitest'
import { mergeSnapshot, quotaWindows, toQuotaView, windowLabel } from '../../src/main/sources/codex/quota'
import { formatReset, quotaTone, shownPercent } from '../../src/renderer/src/quota-format'

// Shape read from the user's account (2026-11-04): 5 h window 0% used, weekly 64% used.
const REAL = {
  limitId: 'codex',
  primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1793739473 },
  secondary: { usedPercent: 64, windowDurationMins: 10080, resetsAt: 1793884694 },
  rateLimitReachedType: null
}

describe('quota windows', () => {
  it('labels by duration and computes remaining = 100 - used', () => {
    expect(quotaWindows(REAL)).toEqual([
      { label: '5 小时', usedPercent: 0, remainingPercent: 100, resetsAt: 1793739473 },
      { label: '每周', usedPercent: 64, remainingPercent: 36, resetsAt: 1793884694 }
    ])
  })

  it("the user's example: 40% used -> 60% remaining", () => {
    const [w] = quotaWindows({ primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: null } })
    expect(w).toMatchObject({ usedPercent: 40, remainingPercent: 60 })
    expect(shownPercent(w, 'used')).toBe(40)
    expect(shownPercent(w, 'remaining')).toBe(60)
  })

  it('orders by duration even if Codex swaps primary/secondary, rounds and clamps', () => {
    const ws = quotaWindows({ primary: { usedPercent: 12.6, windowDurationMins: 10080, resetsAt: null }, secondary: { usedPercent: 130, windowDurationMins: 300, resetsAt: null } })
    expect(ws.map((w) => [w.label, w.usedPercent, w.remainingPercent])).toEqual([['5 小时', 100, 0], ['每周', 13, 87]])
  })

  it('generic labels and missing windows', () => {
    expect(windowLabel(1440)).toBe('1 天')
    expect(windowLabel(120)).toBe('2 小时')
    expect(windowLabel(45)).toBe('45 分钟')
    expect(quotaWindows({ primary: null, secondary: null })).toEqual([])
    expect(quotaWindows(undefined)).toEqual([])
  })

  it('merges sparse updates without clearing known windows', () => {
    const merged = mergeSnapshot(REAL, { primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1793739473 }, secondary: null })
    expect(quotaWindows(merged).map((w) => w.usedPercent)).toEqual([5, 64])
  })

  it('flags a reached limit', () => {
    expect(toQuotaView({ ...REAL, rateLimitReachedType: 'primary' }, true, 0).limitReached).toBe(true)
    expect(toQuotaView(REAL, false, 0).limitReached).toBe(true)
    expect(toQuotaView(REAL, true, 0).limitReached).toBe(false)
  })
})

describe('quota display helpers', () => {
  it('colours by what is left', () => {
    const w = (remaining: number) => ({ label: 'x', usedPercent: 100 - remaining, remainingPercent: remaining })
    expect(quotaTone(w(60), false)).toBe('ok')
    expect(quotaTone(w(19), false)).toBe('warning')
    expect(quotaTone(w(4), false)).toBe('destructive')
    expect(quotaTone(w(90), true)).toBe('destructive')
  })

  it('formats reset times relative to today', () => {
    const now = new Date(2026, 10, 4, 10, 0)
    const at = (d: Date): number => Math.floor(d.getTime() / 1000)
    expect(formatReset(at(new Date(2026, 10, 4, 15, 37)), now)).toBe('今天 15:37')
    expect(formatReset(at(new Date(2026, 10, 5, 5, 7)), now)).toBe('明天 05:07')
    expect(formatReset(at(new Date(2026, 10, 9, 8, 0)), now)).toBe('11月9日 08:00')
    expect(formatReset(undefined, now)).toBe('未知')
  })
})
