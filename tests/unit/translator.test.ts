import { describe, expect, it } from 'vitest'
import { TranslationError } from '../../src/main/translation/provider'
import { splitTemplate, Translator, type TranslateFn } from '../../src/main/translation/translator'

/** Fake service: "translates" by prefixing, keeps placeholders, records what it received. */
function fakeService(opts: { delayMs?: number; failTimes?: number; error?: TranslationError; mangle?: boolean } = {}): { fn: TranslateFn; calls: string[]; maxActive: () => number } {
  const calls: string[] = []
  let active = 0
  let max = 0
  let failures = 0
  const fn: TranslateFn = async (template) => {
    calls.push(template)
    active++
    max = Math.max(max, active)
    await new Promise((r) => setTimeout(r, opts.delayMs ?? 5))
    active--
    if (opts.failTimes && failures < opts.failTimes) {
      failures++
      throw opts.error ?? new TranslationError('server', 'boom')
    }
    return opts.mangle ? template.replace(/⟦C0⟧/, '') : `【译】${template}`
  }
  return { fn, calls, maxActive: () => max }
}

const noSleep = { sleep: async (): Promise<void> => {} }

describe('Translator', () => {
  it('sends only protected text and restores technical content locally', async () => {
    const s = fakeService()
    const t = new Translator(s.fn, 'ns', noSleep)
    const out = await t.translate('Edit `src/app.ts` at C:\\proj\\x.ts now.')
    expect(s.calls[0]).not.toMatch(/src\/app\.ts|C:\\proj/)
    expect(out).toEqual({ kind: 'translated', text: '【译】Edit `src/app.ts` at C:\\proj\\x.ts now.', cacheHit: false })
  })

  it('caches stable text and dedupes concurrent identical requests', async () => {
    const s = fakeService({ delayMs: 20 })
    const t = new Translator(s.fn, 'ns', noSleep)
    const [a, b] = await Promise.all([t.translate('Running the tests.'), t.translate('Running the tests.')])
    expect(s.calls).toHaveLength(1)
    expect(a.kind).toBe('translated')
    expect(b.kind).toBe('translated')
    const c = await t.translate('Running the tests.')
    expect(s.calls).toHaveLength(1)
    expect(c).toMatchObject({ kind: 'translated', cacheHit: true })
  })

  it('does not reuse cache across namespaces (different service or model)', async () => {
    const s = fakeService()
    await new Translator(s.fn, 'model-a', noSleep).translate('Hello there.')
    await new Translator(s.fn, 'model-b', noSleep).translate('Hello there.')
    expect(s.calls).toHaveLength(2)
  })

  it('limits concurrency', async () => {
    const s = fakeService({ delayMs: 15 })
    const t = new Translator(s.fn, 'ns', { ...noSleep, concurrency: 2 })
    await Promise.all(Array.from({ length: 7 }, (_, i) => t.translate(`Sentence number ${'x'.repeat(i + 1)}.`)))
    expect(s.calls).toHaveLength(7)
    expect(s.maxActive()).toBeLessThanOrEqual(2)
  })

  it('retries transient errors a limited number of times', async () => {
    const s = fakeService({ failTimes: 2 })
    const out = await new Translator(s.fn, 'ns', noSleep).translate('Retry me please.')
    expect(out.kind).toBe('translated')
    expect(s.calls).toHaveLength(3)
  })

  it('does not retry auth errors', async () => {
    const s = fakeService({ failTimes: 5, error: new TranslationError('auth', '认证失败') })
    const out = await new Translator(s.fn, 'ns', noSleep).translate('Hello world.')
    expect(out).toEqual({ kind: 'failed', reason: '认证失败' })
    expect(s.calls).toHaveLength(1)
  })

  it('discards and does not cache translations that lost a placeholder', async () => {
    const s = fakeService({ mangle: true })
    const t = new Translator(s.fn, 'ns', { ...noSleep, maxRetries: 0 })
    expect((await t.translate('Open `a.ts` now.')).kind).toBe('failed')
    expect(t.cacheSize).toBe(0)
  })

  it('never sends text that is code only, or contains a private key', async () => {
    const s = fakeService()
    const t = new Translator(s.fn, 'ns', noSleep)
    expect(await t.translate('`npm test`')).toEqual({ kind: 'not-needed' })
    expect((await t.translate('Key:\n-----BEGIN RSA PRIVATE KEY-----\nMIIE')).kind).toBe('blocked')
    expect(s.calls).toHaveLength(0)
  })

  it('splits long text on blank lines and reassembles it in order', async () => {
    const s = fakeService()
    const t = new Translator(s.fn, 'ns', { ...noSleep, chunkChars: 40 })
    const text = 'First paragraph is here.\n\nSecond paragraph is here.\n\nThird paragraph is here.'
    const out = await t.translate(text)
    expect(s.calls.length).toBeGreaterThan(1)
    expect(out.kind === 'translated' && out.text.replace(/【译】/g, '')).toBe(text)
  })

  it('splitTemplate keeps every character', () => {
    const tpl = 'a\n\nb\n\n\nc'
    expect(splitTemplate(tpl, 2).join('')).toBe(tpl)
  })
})
