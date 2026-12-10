import type { Kind, SearchHit } from './types'

export function searchRole(kind: Kind): SearchHit['role'] {
  return kind === 'turn' ? 'question' : kind === 'message' || kind === 'final' ? 'answer' : 'step'
}

export function searchExcerpt(rawText: string, needle: string): string | undefined {
  const text = rawText.trim()
  const at = text.toLowerCase().indexOf(needle)
  if (at < 0) return undefined
  const from = Math.max(0, at - 36)
  const end = at + needle.length + 44
  const excerpt = text.slice(from, end).replace(/\s+/g, ' ').trim()
  return `${from > 0 ? '…' : ''}${excerpt}${end < text.length ? '…' : ''}`
}
