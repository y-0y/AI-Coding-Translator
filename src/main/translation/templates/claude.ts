// T0 deterministic Chinese templates for Claude Code tool events (PRD §6.1).
// Technical values are inserted verbatim as `code` segments; English free text as `en` segments.
import type { Kind, ZhSegment } from '../../../shared/types'

type Input = Record<string, unknown>

const text = (v: string): ZhSegment => ({ t: 'text', v })
const code = (v: string): ZhSegment => ({ t: 'code', v })
const en = (v: string): ZhSegment => ({ t: 'en', v })

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)

export interface ToolDescription {
  kind: Kind
  /** Action phrase without tense, e.g. [读取, `a.ts`]. */
  action: ZhSegment[]
  /** Past-tense phrase used when the tool completed. */
  done: ZhSegment[]
  technical: Record<string, string>
}

function withTarget(verb: string, doneVerb: string, target: string | undefined, kind: Kind, field: string): ToolDescription {
  const technical: Record<string, string> = target ? { [field]: target } : {}
  const t = target ? [code(target)] : []
  return { kind, action: [text(verb), ...t], done: [text(doneVerb), ...t], technical }
}

export function describeTool(toolName: string, input: Input): ToolDescription {
  switch (toolName) {
    case 'Read':
      return withTarget('读取 ', '已读取 ', str(input.file_path), 'file-operation', 'path')
    case 'Write':
      return withTarget('写入文件 ', '已写入文件 ', str(input.file_path), 'file-operation', 'path')
    case 'Edit':
    case 'MultiEdit':
      return withTarget('修改文件 ', '已修改文件 ', str(input.file_path), 'file-operation', 'path')
    case 'NotebookEdit':
      return withTarget('修改笔记本 ', '已修改笔记本 ', str(input.notebook_path), 'file-operation', 'path')
    case 'Glob': {
      const d = withTarget('按模式查找文件 ', '已按模式查找文件 ', str(input.pattern), 'file-operation', 'pattern')
      return addScope(d, str(input.path))
    }
    case 'Grep': {
      const d = withTarget('搜索内容 ', '已搜索内容 ', str(input.pattern), 'file-operation', 'pattern')
      return addScope(d, str(input.path))
    }
    case 'Bash':
    case 'PowerShell': {
      const d = withTarget('运行命令 ', '命令已运行结束 ', str(input.command), 'command', 'command')
      const desc = str(input.description)
      if (desc) {
        d.technical.description = desc // the one-line label of this step in the timeline
        d.action.push(text('（说明：'), en(desc), text('）'))
        d.done.push(text('（说明：'), en(desc), text('）'))
      }
      return d
    }
    case 'WebFetch':
      return withTarget('获取网页 ', '已获取网页 ', str(input.url), 'tool', 'url')
    case 'WebSearch':
      return withTarget('搜索网络 ', '已完成网络搜索 ', str(input.query), 'tool', 'query')
    case 'Task':
    case 'Agent': {
      const desc = str(input.description)
      const tail = desc ? [text('：'), en(desc)] : []
      return { kind: 'tool', action: [text('启动子 Agent'), ...tail], done: [text('子 Agent 已结束'), ...tail], technical: {} }
    }
    case 'TodoWrite': {
      const n = Array.isArray(input.todos) ? input.todos.length : undefined
      const tail = n === undefined ? [] : [text(`（${n} 项）`)]
      return { kind: 'tool', action: [text('更新任务清单'), ...tail], done: [text('已更新任务清单'), ...tail], technical: {} }
    }
    case 'Skill':
      return withTarget('调用技能 ', '已调用技能 ', str(input.skill) ?? str(input.command), 'tool', 'skill')
    case 'AskUserQuestion':
      return { kind: 'question', action: [text('向你提问（请在终端中回答）')], done: [text('提问已结束')], technical: {} }
    case 'ExitPlanMode':
      return { kind: 'approval', action: [text('提交执行计划，等待你确认（请在终端中选择）')], done: [text('执行计划确认流程已结束')], technical: {} }
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName)
  if (mcp) {
    return {
      kind: 'tool',
      action: [text('调用 MCP 工具 '), code(mcp[2]), text('（服务 '), code(mcp[1]), text('）')],
      done: [text('MCP 工具已返回 '), code(mcp[2]), text('（服务 '), code(mcp[1]), text('）')],
      technical: { tool: toolName }
    }
  }
  return { kind: 'tool', action: [text('调用工具 '), code(toolName)], done: [text('工具已返回 '), code(toolName)], technical: { tool: toolName } }
}

function addScope(d: ToolDescription, scope: string | undefined): ToolDescription {
  if (!scope) return d
  d.technical.scope = scope
  const tail = [text('（范围 '), code(scope), text('）')]
  d.action.push(...tail)
  d.done.push(...tail)
  return d
}

export function requestedText(d: ToolDescription): ZhSegment[] {
  return [text('准备'), ...d.action]
}

export function waitingApprovalText(d: ToolDescription): ZhSegment[] {
  return [text('等待你批准：'), ...d.action, text(' —— 请回到终端中选择')]
}

export function completedText(d: ToolDescription): ZhSegment[] {
  return d.done
}

export function failedText(d: ToolDescription): ZhSegment[] {
  return [text('失败：'), ...d.action]
}

const DESTINATIONS: Record<string, string> = {
  session: '仅本会话',
  localSettings: '本项目本地设置',
  projectSettings: '项目设置',
  userSettings: '用户设置'
}

const MODES: Record<string, string> = {
  acceptEdits: '自动接受文件修改',
  plan: '计划模式',
  default: '默认模式',
  bypassPermissions: '跳过权限确认'
}

/**
 * Describe permission_suggestions from a PermissionRequest payload.
 * These are hints only; the real options are the ones shown in the terminal.
 */
export function describePermissionSuggestions(suggestions: unknown): ZhSegment[][] {
  if (!Array.isArray(suggestions)) return []
  return suggestions.map((s): ZhSegment[] => {
    const o = (s ?? {}) as Record<string, unknown>
    const dest = DESTINATIONS[String(o.destination)] ?? String(o.destination ?? '')
    if (o.type === 'setMode') {
      const mode = String(o.mode)
      return [text(`切换为「${MODES[mode] ?? mode}」（${dest}）`)]
    }
    if (o.type === 'addRules' && Array.isArray(o.rules)) {
      const behavior = o.behavior === 'allow' ? '允许' : o.behavior === 'deny' ? '拒绝' : String(o.behavior)
      const rules = o.rules.map((r) => {
        const rr = (r ?? {}) as Record<string, unknown>
        return rr.ruleContent ? `${rr.toolName}(${rr.ruleContent})` : String(rr.toolName)
      })
      return [text(`添加「${behavior}」规则 `), ...rules.map(code), text(`（保存到：${dest}）`)]
    }
    return [text('其他选项：'), code(JSON.stringify(o))]
  })
}
