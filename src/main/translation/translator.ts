// T1/T2 translation: protection -> cache -> bounded queue -> provider -> placeholder check -> restore.
import crypto from 'node:crypto'
import { hasTranslatableText, protect, PROTECTION_VERSION, restore } from './protector'
import { PROMPT_VERSION, TranslationError } from './provider'

export type TranslateFn = (template: string, signal: AbortSignal) => Promise<string>

export type Outcome =
  | { kind: 'translated'; text: string; cacheHit: boolean }
  | { kind: 'not-needed' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'failed'; reason: string }

export interface TranslatorOptions {
  concurrency?: number
  maxRetries?: number
  maxQueue?: number
  cacheSize?: number
  cacheTtlMs?: number
  chunkChars?: number
  sleep?: (ms: number) => Promise<void>
}

const PLACEHOLDER = /⟦[A-Z]\d+⟧/g
const placeholders = (s: string): string[] => (s.match(PLACEHOLDER) ?? []).sort()
const sameMultiset = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Split into chunks of bounded size at block boundaries: blank lines, or the line-break placeholders that
 * stand for them (⟦B…⟧, see protector). A separator stays with the chunk before it.
 */
export function splitTemplate(template: string, max: number): string[] {
  const parts = template.split(/(\n{2,}|⟦B\d+⟧)/)
  const chunks: string[] = []
  let cur = ''
  for (const part of parts) {
    if (cur && cur.length + part.length > max && !/^(?:\n+|⟦B\d+⟧)$/.test(part)) {
      chunks.push(cur)
      cur = ''
    }
    cur += part
  }
  if (cur) chunks.push(cur)
  return chunks
}

export class Translator {
  private cache = new Map<string, { value: string; at: number }>()
  private inflight = new Map<string, Promise<string>>()
  private active = 0
  /** Newest last; served newest-first so what just happened is translated before old history. */
  private waiting: Array<{ go: () => void; drop: (e: Error) => void }> = []
  private abort = new AbortController()
  private readonly o: Required<TranslatorOptions>

  /** `namespace` identifies provider + endpoint + model: changing any of them never reuses old cache entries. */
  constructor(
    private readonly fn: TranslateFn,
    private readonly namespace: string,
    opts: TranslatorOptions = {}
  ) {
    this.o = {
      concurrency: 4,
      maxRetries: 2,
      maxQueue: 100,
      cacheSize: 2000,
      cacheTtlMs: 24 * 3600 * 1000,
      chunkChars: 3000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...opts
    }
  }

  async translate(text: string): Promise<Outcome> {
    const p = protect(text)
    if (!p.ok) return { kind: 'blocked', reason: p.reason }
    if (!hasTranslatableText(p.template)) return { kind: 'not-needed' }
    const chunks = splitTemplate(p.template, this.o.chunkChars)
    let cacheHit = true
    let joined: string
    try {
      const out = await Promise.all(
        chunks.map(async (c) => {
          const r = await this.translateChunk(c)
          if (!r.cached) cacheHit = false
          return r.value
        })
      )
      joined = out.join('')
    } catch (e) {
      return { kind: 'failed', reason: e instanceof Error ? e.message : String(e) }
    }
    const restored = restore(joined, p.table)
    if (!restored.ok) return { kind: 'failed', reason: restored.reason }
    return { kind: 'translated', text: restored.text, cacheHit }
  }

  /** Drop cache and abort in-flight requests (settings changed or user cleared the cache). */
  clear(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.cache.clear()
    this.inflight.clear()
  }

  get cacheSize(): number {
    return this.cache.size
  }

  private key(chunk: string): string {
    return crypto.createHash('sha256').update(`${this.namespace}\u0000${PROMPT_VERSION}\u0000${PROTECTION_VERSION}\u0000${chunk}`).digest('hex')
  }

  private async translateChunk(chunk: string): Promise<{ value: string; cached: boolean }> {
    const key = this.key(chunk)
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < this.o.cacheTtlMs) {
      // LRU: move to the end.
      this.cache.delete(key)
      this.cache.set(key, hit)
      return { value: hit.value, cached: true }
    }
    const pending = this.inflight.get(key)
    if (pending) return { value: await pending, cached: false }
    const promise = this.request(chunk).finally(() => this.inflight.delete(key))
    this.inflight.set(key, promise)
    const value = await promise
    this.cache.set(key, { value, at: Date.now() })
    while (this.cache.size > this.o.cacheSize) this.cache.delete(this.cache.keys().next().value!)
    return { value, cached: false }
  }

  private async request(chunk: string): Promise<string> {
    // A released slot is handed directly to the next waiter, so `active` never exceeds concurrency.
    if (this.active < this.o.concurrency) this.active++
    else {
      // Full: give up the OLDEST waiting request (old history), never the newest content.
      if (this.waiting.length >= this.o.maxQueue) this.waiting.shift()!.drop(new Error('排队的翻译过多，已跳过较早的内容（可点“重试”）'))
      await new Promise<void>((go, drop) => this.waiting.push({ go, drop }))
    }
    const signal = this.abort.signal
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const out = await this.fn(chunk, signal)
          // Only an exact placeholder match is accepted (and later cached).
          if (!sameMultiset(placeholders(out), placeholders(chunk))) throw new Error('译文占位符不一致，已丢弃')
          return out
        } catch (e) {
          if (!(e instanceof TranslationError) || !e.retryable || attempt >= this.o.maxRetries || signal.aborted) throw e
          await this.o.sleep(e.retryAfterMs ?? Math.min(8000, 1000 * 2 ** attempt))
        }
      }
    } finally {
      const next = this.waiting.pop()
      if (next) next.go()
      else this.active--
    }
  }
}
