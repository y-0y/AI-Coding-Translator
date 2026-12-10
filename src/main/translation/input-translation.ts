// Chinese task text typed by the user -> English for Codex.
// The user always sees and can edit the English before anything is sent; nothing here sends to Codex.
import { protect } from './protector'
import type { Translator } from './translator'

export type InputTranslation =
  | { kind: 'translated'; english: string; warnings: string[]; cacheHit: boolean }
  | { kind: 'not-needed'; english: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'failed'; reason: string }

export const MAX_INPUT_CHARS = 20000

const HAN = /[㐀-鿿]/

interface ConstraintRule {
  zh: RegExp
  en: RegExp
  warning: string
}

// Words whose loss would change what the agent does. The model's output is checked locally, not trusted.
const RULES: ConstraintRule[] = [
  {
    zh: /不要|别|勿|禁止|不能|不可|不得|不许|不准|先不|暂时不|暂不|不用|无需|不需要|不必/,
    en: /\b(not|no|never|without|avoid|refrain|nothing|neither|nor|stop)\b|n['’]t\b/i,
    warning: '原文含否定或禁止要求（如“不要”“先不要”），译文中没有找到对应的否定词，请核对后再发送。'
  },
  {
    zh: /只|仅/,
    en: /\b(only|just|solely|exclusively|merely|limit(ed)?)\b/i,
    warning: '原文含“只/仅”等限定，译文中没有找到 only / just 等限定词，请核对后再发送。'
  },
  {
    zh: /先[^不]{0,40}?(再|然后|之后|接着)/,
    en: /\b(first|then|before|after|next|once)\b/i,
    warning: '原文规定了先后顺序（先…再…），译文中没有找到 first / then 等顺序词，请核对后再发送。'
  }
]

export function checkConstraints(chinese: string, english: string): string[] {
  return RULES.filter((r) => r.zh.test(chinese) && !r.en.test(english)).map((r) => r.warning)
}

export async function translateInput(text: string, translator: Translator | undefined): Promise<InputTranslation> {
  if (!text.trim()) return { kind: 'blocked', reason: '内容为空' }
  if (!HAN.test(text)) return { kind: 'not-needed', english: text }
  const p = protect(text)
  if (!p.ok) return { kind: 'blocked', reason: p.reason }
  // User-written instructions are not masked-and-sent: a masked secret would corrupt the instruction.
  if (p.secretCount > 0) return { kind: 'blocked', reason: '内容包含疑似密钥或密码，未发送给翻译服务。请删除后重试，或自行在 Codex 中输入。' }
  if (!translator) return { kind: 'blocked', reason: '未启用翻译：请先在“翻译设置”中启用并配置服务。' }
  const out = await translator.translate(text)
  if (out.kind === 'translated') return { kind: 'translated', english: out.text, warnings: checkConstraints(text, out.text), cacheHit: out.cacheHit }
  if (out.kind === 'not-needed') return { kind: 'not-needed', english: text }
  return { kind: out.kind, reason: out.reason }
}
