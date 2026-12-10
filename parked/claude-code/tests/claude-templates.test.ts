import { describe, expect, it } from 'vitest'
import {
  completedText,
  describePermissionSuggestions,
  describeTool,
  requestedText,
  waitingApprovalText
} from '../../src/main/translation/templates/claude'
import type { ZhSegment } from '../../src/shared/types'

const join = (s: ZhSegment[]): string => s.map((x) => x.v).join('')

describe('T0 Claude templates', () => {
  it('keeps tricky paths and commands verbatim as code segments', () => {
    const path = 'C:\\工作 目录\\a;b%PATH%\\x.ts'
    const d = describeTool('Edit', { file_path: path })
    expect(d.technical.path).toBe(path)
    expect(d.action.find((s) => s.t === 'code')?.v).toBe(path)

    const cmd = 'git log --format="%H" | findstr "fix" && echo $HOME'
    const b = describeTool('Bash', { command: cmd, description: 'Show commits' })
    expect(b.technical.command).toBe(cmd)
    expect(b.kind).toBe('command')
    expect(b.action).toContainEqual({ t: 'en', v: 'Show commits' })
  })

  it('distinguishes requested, waiting and completed phrasing', () => {
    const d = describeTool('Write', { file_path: 'a.ts' })
    expect(join(requestedText(d))).toBe('准备写入文件 a.ts')
    expect(join(waitingApprovalText(d))).toBe('等待你批准：写入文件 a.ts —— 请回到终端中选择')
    expect(join(completedText(d))).toBe('已写入文件 a.ts')
  })

  it('describes search scope', () => {
    const d = describeTool('Grep', { pattern: 'validate\\(', path: 'src' })
    expect(join(requestedText(d))).toBe('准备搜索内容 validate\\(（范围 src）')
  })

  it('handles MCP and unknown tools without guessing purpose', () => {
    expect(join(describeTool('mcp__github__create_issue', {}).action)).toBe('调用 MCP 工具 create_issue（服务 github）')
    expect(join(describeTool('SomeFutureTool', { x: 1 }).action)).toBe('调用工具 SomeFutureTool')
  })

  it('does not crash on missing or wrongly typed inputs', () => {
    expect(join(describeTool('Read', {}).action)).toBe('读取 ')
    expect(join(describeTool('Bash', { command: 42 }).action)).toBe('运行命令 ')
  })

  it('describes permission suggestions with scope kept separate', () => {
    const s = describePermissionSuggestions([
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }
    ])
    expect(join(s[0])).toBe('切换为「自动接受文件修改」（仅本会话）')
    expect(join(s[1])).toBe('添加「允许」规则 Bash(npm test:*)（保存到：本项目本地设置）')
    expect(describePermissionSuggestions(undefined)).toEqual([])
  })
})
