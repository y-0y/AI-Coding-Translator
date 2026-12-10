// T0 deterministic Chinese templates for Codex App Server items (PRD §6.1).
// Technical values are inserted verbatim as `code` segments; English free text as `en` segments.
import type { Kind, ZhSegment } from '../../../shared/types'

type Obj = Record<string, unknown>

const text = (v: string): ZhSegment => ({ t: 'text', v })
const code = (v: string): ZhSegment => ({ t: 'code', v })
const en = (v: string): ZhSegment => ({ t: 'en', v })
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

export interface ItemDescription {
  kind: Kind
  /** Action phrase without tense, e.g. [读取 , `a.ts`]. */
  action: ZhSegment[]
  /** Past-tense phrase for a successful completion. */
  done: ZhSegment[]
  technical: Record<string, string>
}

/** Items that are never shown: reasoning (hidden thinking policy) and internal plumbing. */
export const HIDDEN_ITEM_TYPES = new Set(['reasoning', 'hookPrompt', 'functionCallOutput', 'sleep'])

function list(values: string[]): ZhSegment[] {
  const out: ZhSegment[] = []
  values.forEach((v, i) => out.push(...(i > 0 ? [text('、')] : []), code(v)))
  return out
}

function describeCommand(item: Obj): ItemDescription {
  const actions = arr(item.commandActions)
  const full = str(item.command) ?? ''
  const inner = actions.map((a) => str(a.command)).filter((c): c is string => !!c)
  const technical: Record<string, string> = { command: inner.length ? inner.join('\n') : full }
  if (inner.length && full && full !== technical.command) technical.fullCommand = full
  const cwd = str(item.cwd)
  if (cwd) technical.cwd = cwd

  const types = new Set(actions.map((a) => a.type))
  if (actions.length > 0 && types.size === 1) {
    const only = actions[0].type
    if (only === 'read') {
      const paths = actions.map((a) => str(a.path) ?? str(a.name) ?? '')
      technical.path = paths.join('\n')
      return { kind: 'file-operation', action: [text('读取 '), ...list(paths)], done: [text('已读取 '), ...list(paths)], technical }
    }
    if (only === 'listFiles') {
      const paths = actions.map((a) => str(a.path) ?? '.')
      return { kind: 'file-operation', action: [text('列出文件 '), ...list(paths)], done: [text('已列出文件 '), ...list(paths)], technical }
    }
    if (only === 'search') {
      const a = actions[0]
      const query = str(a.query)
      const scope = str(a.path)
      const q = query ? [code(query)] : [text('（未提供关键词）')]
      const s = scope ? [text('（范围 '), code(scope), text('）')] : []
      return { kind: 'file-operation', action: [text('搜索 '), ...q, ...s], done: [text('已搜索 '), ...q, ...s], technical }
    }
  }
  const shown = code(technical.command)
  return { kind: 'command', action: [text('运行命令 '), shown], done: [text('命令已运行结束 '), shown], technical }
}

function describeFileChange(item: Obj): ItemDescription {
  const changes = arr(item.changes)
  const paths = changes.map((c) => str(c.path) ?? '')
  const technical: Record<string, string> = { path: paths.join('\n') }
  if (changes.length === 1) {
    const kind = obj(changes[0].kind)
    const p = [code(paths[0])]
    if (kind.type === 'add') return { kind: 'file-operation', action: [text('新建文件 '), ...p], done: [text('已新建文件 '), ...p], technical }
    if (kind.type === 'delete') return { kind: 'file-operation', action: [text('删除文件 '), ...p], done: [text('已删除文件 '), ...p], technical }
    const move = str(kind.move_path)
    if (move) {
      technical.movePath = move
      const m = [code(paths[0]), text(' → '), code(move)]
      return { kind: 'file-operation', action: [text('移动并修改文件 '), ...m], done: [text('已移动并修改文件 '), ...m], technical }
    }
    return { kind: 'file-operation', action: [text('修改文件 '), ...p], done: [text('已修改文件 '), ...p], technical }
  }
  const head = `${changes.length} 个文件：`
  return { kind: 'file-operation', action: [text(`修改 ${head}`), ...list(paths)], done: [text(`已修改 ${head}`), ...list(paths)], technical }
}

function describeWebSearch(item: Obj): ItemDescription {
  const action = obj(item.action)
  const query = str(item.query) ?? str(action.query)
  const url = str(action.url)
  if (action.type === 'openPage' && url) return { kind: 'tool', action: [text('打开网页 '), code(url)], done: [text('已打开网页 '), code(url)], technical: { url } }
  if (action.type === 'findInPage') {
    const pattern = str(action.pattern) ?? ''
    return { kind: 'tool', action: [text('在网页中查找 '), code(pattern)], done: [text('已在网页中查找 '), code(pattern)], technical: url ? { url } : {} }
  }
  const q = query ? [code(query)] : []
  return { kind: 'tool', action: [text('搜索网络 '), ...q], done: [text('已完成网络搜索 '), ...q], technical: query ? { query } : {} }
}

export function describeItem(item: Obj): ItemDescription {
  const type = str(item.type) ?? 'unknown'
  switch (type) {
    case 'commandExecution':
      return describeCommand(item)
    case 'fileChange':
      return describeFileChange(item)
    case 'webSearch':
      return describeWebSearch(item)
    case 'mcpToolCall': {
      const tool = str(item.tool) ?? '?'
      const server = str(item.server) ?? '?'
      const segs = [code(tool), text('（服务 '), code(server), text('）')]
      return { kind: 'tool', action: [text('调用 MCP 工具 '), ...segs], done: [text('MCP 工具已返回 '), ...segs], technical: { tool, server } }
    }
    case 'dynamicToolCall': {
      const tool = str(item.tool) ?? '?'
      return { kind: 'tool', action: [text('调用工具 '), code(tool)], done: [text('工具已返回 '), code(tool)], technical: { tool } }
    }
    case 'collabAgentToolCall': {
      const tool = str(item.tool) ?? '?'
      const prompt = str(item.prompt)
      const tail = prompt ? [text('：'), en(prompt)] : []
      return { kind: 'tool', action: [text('协作 Agent 操作 '), code(tool), ...tail], done: [text('协作 Agent 操作已结束 '), code(tool), ...tail], technical: { tool } }
    }
    case 'subAgentActivity': {
      const kind = str(item.kind) ?? ''
      return { kind: 'tool', action: [text('子 Agent 活动 '), code(kind)], done: [text('子 Agent 活动已结束 '), code(kind)], technical: {} }
    }
    case 'imageView': {
      const p = str(item.path) ?? ''
      return { kind: 'file-operation', action: [text('查看图片 '), code(p)], done: [text('已查看图片 '), code(p)], technical: { path: p } }
    }
    case 'imageGeneration':
      return { kind: 'tool', action: [text('生成图片')], done: [text('已生成图片')], technical: {} }
    case 'plan':
      return { kind: 'tool', action: [text('更新执行计划')], done: [text('已更新执行计划')], technical: {} }
    case 'contextCompaction':
      return { kind: 'tool', action: [text('压缩对话上下文')], done: [text('已压缩对话上下文')], technical: {} }
    case 'enteredReviewMode':
      return { kind: 'tool', action: [text('进入代码审查模式')], done: [text('已进入代码审查模式')], technical: {} }
    case 'exitedReviewMode':
      return { kind: 'tool', action: [text('退出代码审查模式')], done: [text('已退出代码审查模式')], technical: {} }
  }
  return { kind: 'unknown', action: [text('Codex 事件 '), code(type)], done: [text('Codex 事件已结束 '), code(type)], technical: {} }
}

export const requestedText = (d: ItemDescription): ZhSegment[] => [text('准备'), ...d.action]
export const runningText = (d: ItemDescription): ZhSegment[] => [text('正在'), ...d.action]
export const waitingApprovalText = (d: ItemDescription): ZhSegment[] => [text('等待你批准：'), ...d.action, text(' —— 请回到终端中选择')]
export const decidedText = (d: ItemDescription): ZhSegment[] => [text('已在终端中作出选择，等待结果：'), ...d.action]
export const declinedText = (d: ItemDescription): ZhSegment[] => [text('已拒绝：'), ...d.action]
export const failedText = (d: ItemDescription, exitCode?: number | null): ZhSegment[] => [
  text(exitCode != null ? `失败（退出码 ${exitCode}）：` : '失败：'),
  ...d.action
]
export const unknownResultText = (d: ItemDescription): ZhSegment[] => [text('结果未知：'), ...d.action]
export function completedText(d: ItemDescription, exitCode?: number | null): ZhSegment[] {
  return exitCode != null && d.kind === 'command' ? [...d.done, text(`（退出码 ${exitCode}）`)] : d.done
}

/** Notes for a command approval request. Hints only; the real options are the ones shown in the TUI. */
export function commandApprovalNote(params: Obj): ZhSegment[] {
  const note: ZhSegment[] = [text('终端中的选项以终端显示为准。')]
  const reason = str(params.reason)
  if (reason) note.push(text(' 理由：'), en(reason))
  const net = obj(params.networkApprovalContext)
  if (str(net.host)) note.push(text(' 需要网络访问：'), code(String(net.host)), text(`（${String(net.protocol ?? '')}）`))
  const amendment = Array.isArray(params.proposedExecpolicyAmendment) ? params.proposedExecpolicyAmendment.map(String) : []
  if (amendment.length) note.push(text(' 终端可能提供“以后不再询问以此开头的命令”选项：'), code(amendment.join(' ')))
  return note
}

export function fileChangeApprovalNote(params: Obj): ZhSegment[] {
  const note: ZhSegment[] = [text('终端中的选项以终端显示为准。')]
  const reason = str(params.reason)
  if (reason) note.push(text(' 理由：'), en(reason))
  const root = str(params.grantRoot)
  if (root) note.push(text(' 请求授予目录写权限：'), code(root))
  return note
}
