import { describe, expect, it } from 'vitest'
import {
  commandApprovalNote,
  completedText,
  describeItem,
  failedText,
  fileChangeApprovalNote,
  requestedText,
  waitingApprovalText
} from '../../src/main/translation/templates/codex'
import type { ZhSegment } from '../../src/shared/types'

const join = (s: ZhSegment[]): string => s.map((x) => x.v).join('')
const ps = 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

describe('T0 Codex templates', () => {
  it('classifies a read-only command as a file read and keeps both command forms verbatim', () => {
    const d = describeItem({
      type: 'commandExecution',
      command: `"${ps}" -Command 'Get-Content -LiteralPath validate.js'`,
      cwd: 'C:\\中文 项目',
      commandActions: [{ type: 'read', command: 'Get-Content -LiteralPath validate.js', name: 'validate.js', path: 'validate.js' }]
    })
    expect(d.kind).toBe('file-operation')
    expect(join(d.action)).toBe('读取 validate.js')
    expect(d.technical.command).toBe('Get-Content -LiteralPath validate.js')
    expect(d.technical.fullCommand).toBe(`"${ps}" -Command 'Get-Content -LiteralPath validate.js'`)
    expect(d.technical.cwd).toBe('C:\\中文 项目')
  })

  it('treats unknown or mixed actions as a plain command', () => {
    const d = describeItem({
      type: 'commandExecution',
      command: 'x',
      commandActions: [
        { type: 'read', command: 'cat a', path: 'a' },
        { type: 'unknown', command: 'npm test -- --grep "a|b"' }
      ]
    })
    expect(d.kind).toBe('command')
    expect(d.technical.command).toBe('cat a\nnpm test -- --grep "a|b"')
  })

  it('describes searches with query and scope', () => {
    const d = describeItem({ type: 'commandExecution', command: 'rg', commandActions: [{ type: 'search', command: 'rg isEmail src', query: 'isEmail', path: 'src' }] })
    expect(join(requestedText(d))).toBe('准备搜索 isEmail（范围 src）')
  })

  it('reports exit codes for commands and distinguishes failure from completion', () => {
    const d = describeItem({ type: 'commandExecution', command: 'npm test', commandActions: [{ type: 'unknown', command: 'npm test' }] })
    expect(join(completedText(d, 0))).toBe('命令已运行结束 npm test（退出码 0）')
    expect(join(failedText(d, 1))).toBe('失败（退出码 1）：运行命令 npm test')
  })

  it('describes file changes by kind, keeping paths verbatim', () => {
    const p = 'C:\\a b\\中文\\x.ts'
    expect(join(describeItem({ type: 'fileChange', changes: [{ path: p, kind: { type: 'add' }, diff: '' }] }).action)).toBe(`新建文件 ${p}`)
    expect(join(describeItem({ type: 'fileChange', changes: [{ path: p, kind: { type: 'delete' }, diff: '' }] }).done)).toBe(`已删除文件 ${p}`)
    expect(join(describeItem({ type: 'fileChange', changes: [{ path: p, kind: { type: 'update', move_path: 'y.ts' }, diff: '' }] }).action)).toBe(`移动并修改文件 ${p} → y.ts`)
    const two = describeItem({ type: 'fileChange', changes: [{ path: 'a', kind: { type: 'update', move_path: null } }, { path: 'b', kind: { type: 'update', move_path: null } }] })
    expect(join(two.action)).toBe('修改 2 个文件：a、b')
  })

  it('handles MCP, web search and unknown items without guessing', () => {
    expect(join(describeItem({ type: 'mcpToolCall', server: 'github', tool: 'create_issue' }).action)).toBe('调用 MCP 工具 create_issue（服务 github）')
    expect(join(describeItem({ type: 'webSearch', query: 'vitest' }).action)).toBe('搜索网络 vitest')
    expect(join(describeItem({ type: 'futureThing' }).action)).toBe('Codex 事件 futureThing')
  })

  it('builds approval texts and notes with scope kept separate', () => {
    const d = describeItem({ type: 'commandExecution', command: 'curl x', commandActions: [{ type: 'unknown', command: 'curl x' }] })
    expect(join(waitingApprovalText(d))).toBe('等待你批准：运行命令 curl x —— 请回到终端中选择')
    const note = join(commandApprovalNote({ reason: 'Need network', networkApprovalContext: { host: 'example.com', protocol: 'https' }, proposedExecpolicyAmendment: ['curl', 'x'] }))
    expect(note).toContain('理由：Need network')
    expect(note).toContain('需要网络访问：example.com（https）')
    expect(note).toContain('不再询问以此开头的命令”选项：curl x')
    expect(join(fileChangeApprovalNote({ grantRoot: 'C:\\out' }))).toContain('请求授予目录写权限：C:\\out')
  })
})
