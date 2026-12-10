import { describe, expect, it } from 'vitest'
import { exportFileName, sessionMarkdown, stamp } from '../../src/renderer/src/session-export'
import type { TimelineItem } from '../../src/shared/types'

const item = (event: Partial<TimelineItem['event']>): TimelineItem => ({
  event: {
    id: 'x', sessionId: 's', sessionGeneration: 0, agent: 'pi', source: 'pi-session-log', evidence: 'structured',
    sequence: 0, revision: 0, observedAt: 0, kind: 'message', executionState: 'completed', originalText: '', finalized: true,
    ...event
  } as TimelineItem['event'],
  translation: { status: 'not-needed' }
})

const meta = { title: '讲解下这个题', agent: 'Pi CLI', projectDir: 'C:\\proj', exportedAt: Date.UTC(2026, 11, 5, 8, 30) }

describe('Markdown export', () => {
  it('writes questions, answers and steps in order, with the header facts', () => {
    const md = sessionMarkdown(meta, [
      item({ kind: 'turn', upstreamId: 'u1', originalText: '解释这个矩阵' }),
      item({ kind: 'tool', toolName: 'read', originalText: 'read src/a.ts', executionState: 'completed' }),
      item({ kind: 'tool', toolName: 'bash', originalText: 'npm test\n输出很长', executionState: 'failed' }),
      item({ kind: 'message', progress: true, originalText: '正在思考…' }),
      item({ kind: 'message', originalText: '先把方程组写成矩阵形式。' }),
      item({ kind: 'final', originalText: '结论：可以分解。' }),
      item({ kind: 'turn', originalText: '会话已开始' }) // divider, not a question
    ])
    expect(md.startsWith('# 讲解下这个题\n')).toBe(true)
    expect(md).toContain('- 来源：Pi CLI')
    expect(md).toContain('- 项目：C:\\proj')
    expect(md).toContain('- 导出时间：')
    expect(md).toContain('## 提问\n\n解释这个矩阵')
    expect(md).toContain('- read src/a.ts') // the label already names the tool
    expect(md).toContain('- bash：npm test（失败）')
    expect(md).not.toContain('输出很长') // only the first line of a step
    expect(md).not.toContain('正在思考') // progress lines are not part of the conversation
    expect(md).toContain('## 说明\n\n先把方程组写成矩阵形式。')
    expect(md).toContain('## 回答\n\n结论：可以分解。')
    expect(md).not.toContain('会话已开始')
    expect(md.endsWith('\n')).toBe(true)
    expect(md).not.toMatch(/\n{3,}/)
  })

  it('keeps the original text and leaves translations out', () => {
    const md = sessionMarkdown(meta, [item({ kind: 'final', originalText: 'Original answer' })])
    expect(md).toContain('Original answer')
  })

  it('formats the export time in local time', () => {
    expect(stamp(new Date(2026, 0, 2, 3, 4).getTime())).toBe('2026-01-02 03:04')
  })

  it('suggests a file name Windows accepts', () => {
    expect(exportFileName('讲解下这个题')).toBe('讲解下这个题.md')
    expect(exportFileName('a/b:c*d?e"f<g>h|i')).toBe('a_b_c_d_e_f_g_h_i.md')
    expect(exportFileName('   ')).toBe('session.md')
    expect(exportFileName('x'.repeat(200))).toHaveLength(83)
  })
})
