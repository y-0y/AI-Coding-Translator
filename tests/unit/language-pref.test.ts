import { afterEach, describe, expect, it } from 'vitest'
import { LANGUAGES, loadLanguage, saveLanguage } from '../../src/renderer/src/language-pref'

// The reading mode used to reset to 中文 on every launch.
const store = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() { return store.size }
} as unknown as Storage

afterEach(() => store.clear())

describe('reading mode', () => {
  it('defaults to Chinese and remembers the choice', () => {
    expect(loadLanguage()).toBe('zh')
    for (const mode of LANGUAGES) {
      saveLanguage(mode)
      expect(loadLanguage()).toBe(mode)
    }
  })

  it('falls back to Chinese for an unknown stored value', () => {
    saveLanguage('klingon' as (typeof LANGUAGES)[number])
    expect(loadLanguage()).toBe('zh')
  })
})
