import { describe, expect, it } from 'vitest'
import { groupSteps, groupStatus, summarize, withoutImageMarkers } from '../../src/renderer/src/step-groups'
import type { Kind, OperationEvent, TimelineItem } from '../../src/shared/types'

let n = 0
function step(kind: Kind, patch: Partial<OperationEvent> = {}, extra: Partial<TimelineItem> = {}): TimelineItem {
  return {
    event: { id: `e${n++}`, sessionId: 's', sessionGeneration: 0, agent: 'claude', source: 'claude-hook', evidence: 'structured', sequence: n, revision: 0, observedAt: 0, kind, executionState: 'completed', originalText: '', finalized: true, ...patch },
    translation: { status: 'skipped' },
    ...extra
  }
}
const read = (p: string) => step('file-operation', { toolName: 'Read', technical: { path: p } })
const edit = (p: string) => step('file-operation', { toolName: 'Edit', technical: { path: p } })
const cmd = (command = 'ls') => step('command', { toolName: 'Bash', technical: { command } })
const described = (description: string, descriptionZh?: string) => step('command', { toolName: 'Bash', technical: { command: 'python - <<EOF ...', description } }, { descriptionZh })
const shape = (items: TimelineItem[]) => groupSteps(items).map((b) => (b.kind === 'steps' ? `[${b.label}]` : b.item.event.kind))

describe('step lines', () => {
  it('every step is a one-line group; messages, questions and approvals break runs', () => {
    expect(shape([step('turn'), read('a.ts'), step('message'), read('b.ts'), cmd(), step('approval'), edit('c.ts')])).toEqual(['turn', '[读取了 a.ts]', 'message', '[读取了 b.ts，运行了 ls]', 'approval', '[编辑了 c.ts]'])
  })

  it('a command with a description is its own line, labelled by the translated description (English until translated)', () => {
    expect(shape([read('a.ts'), described('Check changed files', '检查已更改的文件'), described('Run the tests'), edit('b.ts')])).toEqual(['[读取了 a.ts]', '[检查已更改的文件]', '[Run the tests]', '[编辑了 b.ts]'])
  })

  it('summaries name the files when there are few, count them when there are many', () => {
    const codexRead = step('file-operation', { toolName: 'commandExecution', technical: { path: 'C:/x/a.ts' } })
    const codexSearch = step('file-operation', { toolName: 'commandExecution', technical: { command: 'rg foo' } })
    const codexEdit = step('file-operation', { toolName: 'fileChange', technical: { path: ['C:\\p\\codex-mapper.ts', 'C:\\p\\logs\\codex-rollout.ts'].join('\n') } })
    expect(summarize([codexEdit, codexRead, read('b.ts'), codexSearch, cmd(), cmd()])).toBe('编辑了 codex-mapper.ts, codex-rollout.ts，读取了 a.ts, b.ts，搜索了 1 次，运行了 2 条命令')
    expect(summarize([read('a'), read('b'), read('c'), read('d')])).toBe('读取了 4 个文件')
    expect(summarize([edit('a.ts'), edit('b.ts'), edit('c.ts'), edit('d.ts')])).toBe('编辑了 a.ts, b.ts 等 4 个文件')
  })

  it('reports what needs attention', () => {
    expect(groupStatus([read('a'), step('command', { executionState: 'waiting-user' }), step('command', { executionState: 'failed' }), step('tool', { executionState: 'running' })])).toEqual({ waiting: true, running: 1, failed: 1 })
  })

  it('a failed step reports its exit code (Claude "Exit code 255", Codex exitCode): it is the step that failed, not the translation', () => {
    expect(groupStatus([step('command', { executionState: 'failed', output: 'Exit code 255' })])).toMatchObject({ failed: 1, exitCode: '255' })
    expect(groupStatus([step('command', { executionState: 'failed', technical: { command: 'x', exitCode: '1' } })])).toMatchObject({ failed: 1, exitCode: '1' })
    expect(groupStatus([step('command', { executionState: 'failed' }), step('command', { executionState: 'failed' })])).toEqual({ waiting: false, running: 0, failed: 2 })
  })

  it('removes the CLI\'s image markers from text shown in Chinese', () => {
    expect(withoutImageMarkers('[Image #33] [Image #34]第一个是我的')).toBe('第一个是我的')
  })
})

describe('step descriptions are translated (short, like questions)', async () => {
  const { TranslationCoordinator } = await import('../../src/main/translation/coordinator')
  const { Translator } = await import('../../src/main/translation/translator')
  const setup = () => {
    const done: string[] = []
    const asked: string[] = []
    const c = new TranslationCoordinator((_s, id) => done.push(id))
    c.configure(new Translator(async (t) => (asked.push(t), `【译】${t}`), 'ns', { sleep: async () => {} }))
    return { c, done, asked, flush: () => new Promise((r) => setTimeout(r, 20)) }
  }

  it('a live command description is translated right away; the overlay is keyed separately from the step', async () => {
    const { c, done, flush } = setup()
    const item = described('Run the tests')
    expect(c.decorate([item])[0].descriptionZh).toBeUndefined()
    await flush()
    expect(done).toEqual([item.event.id])
    expect(c.decorate([item])[0]).toMatchObject({ descriptionZh: '【译】Run the tests', translation: { status: 'skipped' } })
  })

  it('history descriptions wait until their line is on screen (request), so opening a long session costs nothing up front', async () => {
    const { c, asked, flush } = setup()
    const items = Array.from({ length: 50 }, (_, k) => described(`Step ${k}`))
    items.forEach((i) => (i.event.history = true))
    c.decorate(items)
    await flush()
    expect(asked).toEqual([])
    c.request(items[7].event.id) // scrolled into view
    c.decorate([items[7]])
    await flush()
    expect(asked).toEqual(['Step 7'])
    expect(c.decorate([items[7]])[0].descriptionZh).toBe('【译】Step 7')
  })
})

describe('automated sessions', async () => {
  const { isAutomated } = await import('../../src/shared/session-filter')
  it('codex exec runs are automated; interactive and desktop sessions are not', () => {
    expect(isAutomated({ origin: 'codex_exec' })).toBe(true)
    for (const origin of ['codex-tui', 'Codex Desktop', 'codex_work_desktop', 'cli', undefined]) expect(isAutomated({ origin })).toBe(false)
  })
})

describe('title text', () => {
  it('drops the terminal\'s pasted_content wrapper but keeps the pasted text', () => {
    expect(withoutImageMarkers('<pasted_content id="149d"> pip install pyspark </pasted_content>')).toBe('pip install pyspark')
    expect(withoutImageMarkers('[Image #2] look <pasted_content id="1">x</pasted_content>')).toBe('look x')
  })
})
