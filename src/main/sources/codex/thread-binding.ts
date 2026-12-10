// Chooses which App Server thread belongs to a Codex TUI that this app launched.
// Real runs showed (SPIKE_REPORT, Codex): the daemon keeps old threads loaded, and Codex creates
// ephemeral helper threads (e.g. threadSource "thread_title") in the same cwd. Both must be excluded.

export interface ThreadInfo {
  id: string
  cwd?: string
  createdAt?: number | string
  ephemeral?: boolean
  parentThreadId?: string | null
  preview?: string
  updatedAt?: number | string
  status?: { type?: string; activeFlags?: string[] }
}

const norm = (p: string): string => p.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()

/** Windows path equality: case-insensitive, separator- and trailing-slash-agnostic. */
export const samePath = (a: string, b: string): boolean => norm(a) === norm(b)

export function isCandidate(t: ThreadInfo, projectDir: string, launchedAtSec: number, taken: ReadonlySet<string>): boolean {
  return (
    typeof t.cwd === 'string' &&
    norm(t.cwd) === norm(projectDir) &&
    t.ephemeral !== true &&
    !t.parentThreadId &&
    Number(t.createdAt) >= launchedAtSec &&
    !taken.has(t.id)
  )
}

/** Earliest matching thread created after launch, or undefined. */
export function pickThread(threads: ThreadInfo[], projectDir: string, launchedAtSec: number, taken: ReadonlySet<string>): ThreadInfo | undefined {
  return threads
    .filter((t) => isCandidate(t, projectDir, launchedAtSec, taken))
    .sort((a, b) => Number(a.createdAt) - Number(b.createdAt))[0]
}

/**
 * Sessions the user can attach to manually (e.g. a Codex window started before the app restarted):
 * user-facing top-level threads only, not already observed. Sessions that already have a prompt come
 * first (most recently active first); empty, never-used windows last.
 */
export function attachableThreads(threads: ThreadInfo[], taken: ReadonlySet<string>): ThreadInfo[] {
  return threads
    .filter((t) => typeof t.cwd === 'string' && t.ephemeral !== true && !t.parentThreadId && !taken.has(t.id))
    .sort((a, b) => Number(!!b.preview) - Number(!!a.preview) || Number(b.updatedAt ?? b.createdAt) - Number(a.updatedAt ?? a.createdAt))
}
