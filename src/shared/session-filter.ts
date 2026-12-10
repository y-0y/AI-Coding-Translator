// Sessions started by `codex exec` are scripted, single-shot runs (e.g. a batch evaluation job), not
// conversations to watch: hidden from the sidebar by default (nothing is deleted; a toggle shows them).
import type { LogSession } from './types'

const AUTOMATED_ORIGINS = new Set(['codex_exec'])

export const isAutomated = (s: Pick<LogSession, 'origin'>): boolean => !!s.origin && AUTOMATED_ORIGINS.has(s.origin)
