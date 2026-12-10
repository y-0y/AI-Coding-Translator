// Reading mode of a conversation (renderer only, remembered in localStorage).
// Kept apart from display-prefs.ts so tests can load it without a DOM.

export const LANGUAGES = ['zh', 'bilingual', 'original'] as const
export type Language = (typeof LANGUAGES)[number]

const KEY = 'act.language'

export function loadLanguage(): Language {
  const v = localStorage.getItem(KEY)
  return LANGUAGES.includes(v as Language) ? (v as Language) : 'zh'
}

export function saveLanguage(v: Language): void {
  localStorage.setItem(KEY, v)
}
