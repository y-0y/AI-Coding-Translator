import { describe, expect, it } from 'vitest'
import { isCandidate, pickThread, type ThreadInfo } from '../../src/main/sources/codex/thread-binding'
import { loadFixture } from '../helpers'

const dir = 'C:\\Users\\dev\\proj'
const launched = 1_000

describe('thread binding', () => {
  const none = new Set<string>()

  it('picks the earliest non-ephemeral top-level thread in the project created after launch', () => {
    const threads: ThreadInfo[] = [
      { id: 'old', cwd: dir, createdAt: 999 }, // left loaded by an earlier TUI
      { id: 'title', cwd: dir, createdAt: 1_005, ephemeral: true }, // thread_title helper
      { id: 'sub', cwd: dir, createdAt: 1_002, parentThreadId: 'main' }, // sub-agent
      { id: 'other', cwd: 'C:\\elsewhere', createdAt: 1_001 },
      { id: 'later', cwd: dir, createdAt: 1_010 },
      { id: 'main', cwd: dir, createdAt: 1_003 }
    ]
    expect(pickThread(threads, dir, launched, none)?.id).toBe('main')
  })

  it('skips threads already bound by another session', () => {
    const threads: ThreadInfo[] = [
      { id: 'a', cwd: dir, createdAt: 1_001 },
      { id: 'b', cwd: dir, createdAt: 1_002 }
    ]
    expect(pickThread(threads, dir, launched, new Set(['a']))?.id).toBe('b')
  })

  it('compares Windows paths case-insensitively and ignores trailing separators', () => {
    expect(isCandidate({ id: 'x', cwd: 'c:/users/DEV/proj/', createdAt: 1_001 }, dir, launched, none)).toBe(true)
  })

  it('returns undefined when nothing matches', () => {
    expect(pickThread([], dir, launched, none)).toBeUndefined()
  })

  it('excludes the real thread_title helper thread recorded from Codex 0.166', () => {
    const started = loadFixture('codex-app-server', 'approval-declined.jsonl').find((m) => m.method === 'thread/started')!
    const t = (started.params as { thread: ThreadInfo }).thread
    expect(t.ephemeral).toBe(true)
    expect(isCandidate(t, t.cwd!, 0, none)).toBe(false)
  })
})
