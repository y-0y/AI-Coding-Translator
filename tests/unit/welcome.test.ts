import { describe, expect, it } from 'vitest'
import { compactTimeAgo, formatOrigin, groupByProject, groupByTime, matchesEntry, recentSessions, timeAgo } from '../../src/renderer/src/welcome'
import type { LogSession } from '../../src/shared/types'

const log = (id: string, extra: Partial<LogSession> = {}): LogSession => ({ agent: 'claude', id, cwd: 'C:\\work\\shop', preview: `question ${id}`, updatedAt: 1000, ...extra })

describe('home conversations', () => {
  it('lists all three tools together, with working and waiting sessions first', () => {
    const list = recentSessions([
      log('recent', { agent: 'codex', updatedAt: 900 }),
      log('busy', { agent: 'antigravity' as LogSession['agent'], updatedAt: 50, activity: 'working' }),
      log('waiting', { updatedAt: 40, activity: 'waiting-user' }),
      log('old', { updatedAt: 100 })
    ])
    expect(list.map((entry) => entry.id)).toEqual(['busy', 'waiting', 'recent', 'old'])
    expect(list[0]).toMatchObject({ folder: 'shop', title: 'question busy', cwd: 'C:\\work\\shop' })
  })

  it('prefers the saved title, keeps distinct preview as subtitle, and filters automated runs', () => {
    const list = recentSessions([
      log('a', { preview: '[Image #1] Why is this slow?\nmore' }),
      log('b', { name: 'Checkout perf', preview: 'Check why checkout is slow' }),
      log('c', { preview: '' }),
      log('d', { agent: 'codex', origin: 'codex_exec' })
    ])
    expect(Object.fromEntries(list.map((entry) => [entry.id, entry.title]))).toEqual({ a: 'Why is this slow?', b: 'Checkout perf', c: '还没有提问' })
    expect(list.find((entry) => entry.id === 'b')?.subtitle).toBe('Check why checkout is slow')
    expect(list.find((entry) => entry.id === 'a')?.subtitle).toBeUndefined()
    expect(recentSessions([log('d', { agent: 'codex', origin: 'codex_exec' })], true)).toHaveLength(1)
  })

  it('normalizes known and scoped client origins cleanly', () => {
    expect(formatOrigin('@agentclientprotocol/codex-acp')).toBe('ACP')
    expect(formatOrigin('orca_desktop')).toBe('Orca 桌面端')
    expect(formatOrigin('@acme/custom-runner')).toBe('custom-runner')
    expect(formatOrigin(undefined)).toBeUndefined()
  })

  it('groups sessions by activity and calendar day', () => {
    const now = new Date(2026, 10, 17, 15, 0).getTime()
    const entries = recentSessions([
      log('run', { updatedAt: now - 10_000, activity: 'working' }),
      log('today', { updatedAt: now - 30 * 60_000 }),
      log('yest', { updatedAt: new Date(2026, 10, 16, 20, 0).getTime() }),
      log('older', { updatedAt: new Date(2026, 10, 14, 9, 0).getTime() })
    ])
    const groups = groupByTime(entries, now)
    expect(groups.map((g) => [g.id, g.entries.map((e) => e.id)])).toEqual([
      ['active', ['run']],
      ['today', ['today']],
      ['yesterday', ['yest']],
      ['earlier', ['older']]
    ])
  })

  it('groups sessions by project directory with active projects prioritized', () => {
    const entries = recentSessions([
      log('a', { cwd: 'C:\\work\\alpha', updatedAt: 5000 }),
      log('b', { cwd: 'C:\\work\\beta', updatedAt: 1000, activity: 'waiting-user' }),
      log('c', { cwd: 'c:\\work\\alpha', updatedAt: 4000 })
    ])
    const groups = groupByProject(entries)
    expect(groups.map((g) => [g.label, g.entries.map((e) => e.id), g.activeCount])).toEqual([
      ['beta', ['b'], 1],
      ['alpha', ['a', 'c'], 0]
    ])
  })

  it('matches search queries across title, subtitle, origin, folder, and id', () => {
    const [entry] = recentSessions([
      log('abc-99', { agent: 'codex', name: 'DNS setup', preview: 'Configure FlClash', cwd: 'C:\\proj\\small-problem', origin: '@agentclientprotocol/codex-acp' })
    ])
    expect(matchesEntry(entry, 'flclash')).toBe(true)
    expect(matchesEntry(entry, 'small-problem')).toBe(true)
    expect(matchesEntry(entry, 'acp')).toBe(true)
    expect(matchesEntry(entry, 'abc-99')).toBe(true)
    expect(matchesEntry(entry, 'unrelated')).toBe(false)
  })
})

describe('welcome: time ago', () => {
  const now = new Date(2026, 10, 17, 15, 0).getTime()
  it('says how long ago in plain Chinese', () => {
    expect(timeAgo(now - 20_000, now)).toBe('刚刚')
    expect(timeAgo(now - 5 * 60_000, now)).toBe('5 分钟前')
    expect(timeAgo(now - 3 * 3600_000, now)).toBe('3 小时前')
    expect(timeAgo(new Date(2026, 10, 16, 23, 0).getTime(), now)).toBe('昨天')
    expect(timeAgo(new Date(2026, 10, 13, 9, 0).getTime(), now)).toBe('4 天前')
    expect(timeAgo(new Date(2026, 9, 2, 9, 0).getTime(), now)).toBe('10 月 2 日')
  })

  it('uses short elapsed times for single-line session rows', () => {
    expect(compactTimeAgo(now - 59_999, now)).toBe('刚刚')
    expect(compactTimeAgo(now - 59 * 60_000, now)).toBe('59m')
    expect(compactTimeAgo(now - 3_600_000, now)).toBe('1h')
    expect(compactTimeAgo(now - 23 * 3_600_000, now)).toBe('23h')
    expect(compactTimeAgo(now - 24 * 3_600_000, now)).toBe('1d')
  })
})

