// Repro (2026-11-07): a translated answer with a Markdown table lost its line structure. The model joined
// the intro sentence and the table header ("以下是精简版本：| # | 论文 |…"), so the table no longer rendered.
// Line structure is protected like code: whatever the model does with line breaks, tables, lists and
// headings come back intact.
import { describe, expect, it } from 'vitest'
import { Translator } from '../../src/main/translation/translator'
import { parseMarkdown } from '../../src/renderer/src/markdown'

const SOURCE = [
  'Here is the condensed version:',
  '',
  '| # | Paper | Technique | Key result |',
  '|---|---|---|---|',
  '| 1 | Mei 2023 | FBG inside the cell | Survives thermal runaway. |',
  '| 6 | Huang 2024 | Multi-point FBG array | Core runs hotter than the surface. |',
  '',
  'Notes:',
  '- First point',
  '- Second point'
].join('\n')

/** Translates word by word and, like the real model did, joins lines (worst case: every line break). */
function mergingTranslator(joinAll: boolean): Translator {
  const words: Record<string, string> = { Here: '以下', is: '是', the: '', condensed: '精简', version: '版本', Paper: '论文', Technique: '技术', Key: '关键', result: '结果', Notes: '备注', First: '第一', Second: '第二', point: '点' }
  return new Translator(async (t) => {
    const zh = t.replace(/[A-Za-z]+/g, (w) => words[w] ?? w)
    return joinAll ? zh.replace(/\s*\n\s*/g, ' ') : zh.replace(/:\s*\n\s*\n\s*/, '：')
  }, 'ns', { sleep: async () => {} })
}

const tableOf = (md: string): boolean => JSON.stringify(parseMarkdown(md)).includes('"table"')

describe('Markdown structure survives translation', () => {
  it('the source renders as a table (sanity)', () => {
    expect(tableOf(SOURCE)).toBe(true)
  })

  for (const joinAll of [false, true]) {
    it(joinAll ? 'even if the model joins every line break' : 'when the model joins the intro and the table header (the reported case)', async () => {
      const out = await mergingTranslator(joinAll).translate(SOURCE)
      if (out.kind !== 'translated') throw new Error(JSON.stringify(out))
      expect(tableOf(out.text)).toBe(true)
      const lines = out.text.split('\n')
      expect(lines.some((l) => /^\|---\|---\|---\|---\|$/.test(l))).toBe(true) // the rule row is intact
      expect(lines.filter((l) => l.startsWith('|'))).toHaveLength(4)
      expect(lines.filter((l) => l.startsWith('- '))).toHaveLength(2)
    })
  }
})
