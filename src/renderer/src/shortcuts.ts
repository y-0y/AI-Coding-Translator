// Keyboard flow shared by the session lists (home cards and sidebar rows) and the global shortcuts.
// Pure helpers only: the components walk the DOM, the tests cover the decisions.

const MOVES: Record<string, 'next' | 'previous' | 'first' | 'last'> = {
  ArrowDown: 'next',
  j: 'next',
  ArrowUp: 'previous',
  k: 'previous',
  Home: 'first',
  g: 'first',
  End: 'last',
  G: 'last'
}

/** Index of the row to focus for a key press; -1 when the key does not move the focus. */
export function nextRowIndex(current: number, key: string, length: number): number {
  const move = MOVES[key]
  if (!move || length <= 0) return -1
  if (move === 'first') return 0
  if (move === 'last') return length - 1
  if (current < 0) return move === 'next' ? 0 : length - 1
  return Math.min(length - 1, Math.max(0, current + (move === 'next' ? 1 : -1)))
}

/** Neighbouring session for Ctrl+Up/Down. The list does not wrap, so the ends stay put. */
export function neighbourIndex(current: number, step: 1 | -1, length: number): number {
  const next = current + step
  return current >= 0 && next >= 0 && next < length ? next : -1
}

/** Global shortcuts stay out of the way while the user types. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: unknown; isContentEditable?: unknown } | null
  if (!el || typeof el.tagName !== 'string') return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true
}
