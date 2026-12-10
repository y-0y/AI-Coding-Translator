// Local content protection before remote translation (PRD §7, invariants I2/I3).
// Code, paths, URLs, file names and suspected secrets are replaced by typed placeholders ⟦X0⟧.
// The restore table never leaves this process. Secrets are not restored into translations.

import { CODEX_FILE_CITATION } from '../../shared/codex-file-citation'

export const PROTECTION_VERSION = 3

export type ProtectResult =
  | { ok: true; template: string; table: Map<string, string>; secretCount: number }
  | { ok: false; reason: string }

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
const SECRET_MASK = '[已隐藏的敏感内容]'

interface Rule {
  type: string
  re: RegExp
  secret?: boolean
}

// Order matters: larger constructs first so their contents are not split by later rules.
const RULES: Rule[] = [
  { type: 'C', re: /```[\s\S]*?```/g }, // fenced code block
  { type: 'C', re: /`[^`\n]+`/g }, // inline code
  { type: 'P', re: new RegExp(CODEX_FILE_CITATION.source, 'g') },
  // Secrets
  { type: 'S', secret: true, re: /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g },
  { type: 'S', secret: true, re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { type: 'S', secret: true, re: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'S', secret: true, re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: 'S', secret: true, re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g }, // JWT
  { type: 'S', secret: true, re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { type: 'S', secret: true, re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s]+/gi }, // URL with credentials
  // key = value where the value looks like a credential (contains a digit, at least 8 chars)
  { type: 'S', secret: true, re: /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*["']?(?=[^\s"']*\d)[^\s"']{8,}/gi },
  // URLs
  { type: 'U', re: /\bhttps?:\/\/[^\s<>"'`)\]]+[^\s<>"'`)\].,;:!?]/g },
  // Windows paths (drive and UNC), then POSIX-like paths
  { type: 'P', re: /(?:\b[A-Za-z]:\\|\\\\)[^\s"'`<>|*?\n]+/g },
  // POSIX-like: ~/x, ./x, ../x, or /a/b (two+ segments); not "and/or"
  { type: 'P', re: /(?<![\w/.:\\])(?:(?:~|\.{1,2})\/[\w.@-]+(?:\/[\w.@-]+)*|\/[\w.@-]+(?:\/[\w.@-]+)+)/g },
  // File names with a known extension
  {
    type: 'F',
    re: /\b[\w-][\w.-]*\.(?:js|mjs|cjs|ts|tsx|jsx|json|jsonl|md|txt|cmd|bat|ps1|sh|py|rs|go|java|kt|c|h|cpp|cs|rb|php|html|css|scss|vue|ya?ml|toml|ini|cfg|lock|xml|sql|env|log|exe|dll)\b/g
  },
  // Markdown line structure (models sometimes join lines, e.g. an intro sentence with a table header,
  // which breaks the table): a table's rule row ("|---|---|"), and the line break(s) before a table row,
  // list item, heading or quote, and blank lines between blocks. Restored exactly, see restore().
  { type: 'T', re: /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm },
  { type: 'B', re: /\n(?:[ \t]*\n)*(?=[ \t]*(?:\||⟦T\d+⟧|[-*+][ \t]|\d+[.)][ \t]|#{1,6}[ \t]|>))|\n(?:[ \t]*\n)+/g }
]

/** Line-break placeholders: whatever whitespace the model put around them is replaced by the original. */
const LINE_BREAK = /[ \t]*\n*(⟦B\d+⟧)\n*/g

const PLACEHOLDER = /⟦([A-Z])(\d+)⟧/g

export function protect(text: string): ProtectResult {
  if (PRIVATE_KEY.test(text)) return { ok: false, reason: '包含私钥内容，未发送翻译' }
  if (/[⟦⟧]/.test(text)) return { ok: false, reason: '原文包含保留标记字符，未发送翻译' }
  const table = new Map<string, string>()
  let secretCount = 0
  let n = 0
  let template = text
  for (const rule of RULES) {
    template = template.replace(rule.re, (match) => {
      // Never re-protect inside an existing placeholder.
      if (/⟦[A-Z]\d+⟧/.test(match)) return match
      const key = `⟦${rule.type}${n++}⟧`
      table.set(key, rule.secret ? SECRET_MASK : match)
      if (rule.secret) secretCount++
      return key
    })
  }
  return { ok: true, template, table, secretCount }
}

export type RestoreResult = { ok: true; text: string } | { ok: false; reason: string }

/** Every placeholder must appear exactly once, unchanged; otherwise the translation is discarded. */
export function restore(translated: string, table: Map<string, string>): RestoreResult {
  const seen = new Map<string, number>()
  for (const m of translated.matchAll(PLACEHOLDER)) seen.set(m[0], (seen.get(m[0]) ?? 0) + 1)
  for (const key of table.keys()) {
    if (seen.get(key) !== 1) return { ok: false, reason: `译文占位符不一致（${key}），已丢弃` }
  }
  for (const key of seen.keys()) {
    if (!table.has(key)) return { ok: false, reason: `译文出现未知占位符（${key}），已丢弃` }
  }
  return { ok: true, text: translated.replace(LINE_BREAK, '$1').replace(PLACEHOLDER, (k) => table.get(k)!) }
}

/** Remove code and URLs, then compare Han characters with Latin words. */
export function isMostlyChinese(text: string): boolean {
  const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]+`/g, ' ').replace(/https?:\/\/\S+/g, ' ')
  const han = (prose.match(/[㐀-鿿]/g) ?? []).length
  const words = (prose.match(/[A-Za-z]{2,}/g) ?? []).length
  return han > 0 && han >= words
}

/** Whether there is any natural language left to translate after protection. */
/** Natural language left after protection: Latin words (English source) or Han characters (Chinese source). */
export function hasTranslatableText(template: string): boolean {
  return /[A-Za-z]{2,}|[㐀-鿿]/.test(template.replace(PLACEHOLDER, ' '))
}
