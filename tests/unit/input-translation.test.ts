import { describe, expect, it } from 'vitest'
import { checkConstraints, translateInput } from '../../src/main/translation/input-translation'
import { Translator } from '../../src/main/translation/translator'

// The user's reference example.
const ZH = '结账页面太慢了，帮我找出原因，先不要改代码。'
const EN_GOOD = "The checkout page is too slow. Find out why, and don't change any code yet."
const EN_LOST_NEGATION = 'The checkout page is too slow. Find out why, and change the code.'

const fake = (fn: (t: string) => string = (t) => t): { t: Translator; sent: string[] } => {
  const sent: string[] = []
  return {
    sent,
    t: new Translator(async (tpl) => {
      sent.push(tpl)
      return fn(tpl)
    }, 'zh-en-test', { sleep: async () => {} })
  }
}

describe('checkConstraints (local safety net, the model is not trusted)', () => {
  it('accepts the reference translation', () => {
    expect(checkConstraints(ZH, EN_GOOD)).toEqual([])
  })

  it('warns when a negation was dropped', () => {
    const w = checkConstraints(ZH, EN_LOST_NEGATION)
    expect(w).toHaveLength(1)
    expect(w[0]).toContain('否定')
  })

  it('warns about lost "only" and lost ordering', () => {
    expect(checkConstraints('只修改 README', 'Modify the README')[0]).toContain('只/仅')
    expect(checkConstraints('只修改 README', 'Only modify the README')).toEqual([])
    expect(checkConstraints('先运行测试，再修复失败的用例', 'Run the tests and fix the failing cases')[0]).toContain('顺序')
    expect(checkConstraints('先运行测试，再修复失败的用例', 'First run the tests, then fix the failing cases')).toEqual([])
  })

  it('recognises common English negation forms', () => {
    for (const en of ["Don't touch it", 'Do not touch it', 'Never touch it', 'Leave it without changes', 'It shouldn’t change']) {
      expect(checkConstraints('不要改动它', en)).toEqual([])
    }
  })
})

describe('translateInput', () => {
  it('translates Chinese and returns warnings computed on the result', async () => {
    const { t } = fake(() => EN_LOST_NEGATION)
    const r = await translateInput(ZH, t)
    expect(r).toMatchObject({ kind: 'translated', english: EN_LOST_NEGATION })
    expect(r.kind === 'translated' && r.warnings.length).toBe(1)
  })

  it('keeps file names, paths and code exact and never sends them to the service', async () => {
    const { t, sent } = fake()
    const text = '检查 `src/checkout.tsx` 和 C:\\proj\\api\\cart.ts，运行 `npm test -- --grep "pay|cart"`'
    const r = await translateInput(text, t)
    expect(sent[0]).not.toMatch(/checkout\.tsx|cart\.ts|npm test/)
    expect(r.kind === 'translated' && r.english).toBe(text) // fake echoes the template; restore is exact
  })

  it('passes English input through untouched without calling the service', async () => {
    const { t, sent } = fake()
    expect(await translateInput('Run the tests -- quickly', t)).toEqual({ kind: 'not-needed', english: 'Run the tests -- quickly' })
    expect(sent).toHaveLength(0)
  })

  it('refuses to send text containing secrets to the translator', async () => {
    const { t, sent } = fake()
    const r = await translateInput('用这个 key 调用接口：sk-abcdefghijklmnopqrstuvwx', t)
    expect(r.kind).toBe('blocked')
    expect(sent).toHaveLength(0)
  })

  it('explains when translation is not configured, and rejects empty input', async () => {
    expect((await translateInput('你好', undefined)).kind).toBe('blocked')
    expect((await translateInput('   ', undefined)).kind).toBe('blocked')
  })
})
