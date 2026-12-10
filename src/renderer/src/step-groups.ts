// Tool steps are shown as one grey line each (click to see the details), like the CLI's own transcript view:
// - a step with a short description (Claude's Bash/PowerShell "description") is its own line, labelled by it
//   ("检查已更改的文件、tsconfig 和失败的测试", translated when available);
// - other consecutive steps share one summary line ("编辑了 a.ts, b.ts，读取了 c.ts，运行了 2 条命令").
// Messages, questions and approvals break a run.
import type { TimelineItem } from '../../shared/types'

export type Block = { kind: 'item'; item: TimelineItem } | { kind: 'steps'; id: string; items: TimelineItem[]; label: string }

const GROUPABLE = new Set(['file-operation', 'command', 'tool'])

export function groupSteps(items: TimelineItem[]): Block[] {
  const out: Block[] = []
  let run: TimelineItem[] = []
  const flush = (): void => {
    if (run.length) out.push({ kind: 'steps', id: run[0].event.id, items: run, label: summarize(run) })
    run = []
  }
  for (const item of items) {
    if (!GROUPABLE.has(item.event.kind)) {
      flush()
      out.push({ kind: 'item', item })
      continue
    }
    const description = item.event.technical?.description
    if (description) {
      flush()
      out.push({ kind: 'steps', id: item.event.id, items: [item], label: item.descriptionZh ?? description })
      continue
    }
    run.push(item)
  }
  flush()
  return out
}

type Class = 'edit' | 'read' | 'search' | 'command' | 'tool'
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'fileChange'])
const SEARCH_TOOLS = new Set(['Glob', 'Grep'])

export function classify(i: TimelineItem): Class {
  const tool = i.event.toolName ?? ''
  if (EDIT_TOOLS.has(tool)) return 'edit'
  if (SEARCH_TOOLS.has(tool)) return 'search'
  if (tool === 'Read') return 'read'
  if (i.event.kind === 'command') return 'command'
  // Codex read-only shell actions: a read has a file path, a search / listing does not.
  if (i.event.kind === 'file-operation') return i.event.technical?.path ? 'read' : 'search'
  return 'tool'
}

const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const names = (list: string[]): string => (list.length <= 3 ? list.join(', ') : `${list.slice(0, 2).join(', ')} 等 ${list.length} 个文件`)
const firstLine = (s: string): string => {
  const line = s.split('\n').find((l) => l.trim())?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 60)}…` : line
}

/** "编辑了 a.ts, b.ts，读取了 c.ts，搜索了 2 次，运行了 npm test" */
export function summarize(items: TimelineItem[]): string {
  const edited: string[] = []
  const read: string[] = []
  const commands: string[] = []
  const tools: TimelineItem[] = []
  let searches = 0
  const addPaths = (list: string[], i: TimelineItem): void => {
    const paths = (i.event.technical?.path ?? '').split('\n').filter(Boolean)
    if (!paths.length) list.push('文件')
    for (const p of paths) if (!list.includes(baseName(p))) list.push(baseName(p))
  }
  for (const i of items) {
    const c = classify(i)
    if (c === 'edit') addPaths(edited, i)
    else if (c === 'read') addPaths(read, i)
    else if (c === 'search') searches++
    else if (c === 'command') commands.push(firstLine(i.event.technical?.command ?? i.event.originalText))
    else tools.push(i)
  }
  const parts: string[] = []
  if (edited.length) parts.push(`编辑了 ${names(edited)}`)
  if (read.length) parts.push(read.length <= 3 ? `读取了 ${read.join(', ')}` : `读取了 ${read.length} 个文件`)
  if (searches) parts.push(`搜索了 ${searches} 次`)
  if (commands.length) parts.push(commands.length === 1 ? `运行了 ${commands[0]}` : `运行了 ${commands.length} 条命令`)
  if (tools.length) parts.push(tools.length === 1 ? (tools[0].translation.segments ?? []).map((s) => s.v).join('') || '调用了 1 个工具' : `调用了 ${tools.length} 个工具`)
  return parts.join('，')
}

/** What needs attention inside a group (shown on the collapsed line). `exitCode`: of the one failed step, if known. */
export function groupStatus(items: TimelineItem[]): { waiting: boolean; running: number; failed: number; exitCode?: string } {
  let running = 0
  let waiting = false
  const failed: TimelineItem[] = []
  for (const i of items) {
    const s = i.event.executionState
    if (s === 'waiting-user') waiting = true
    else if (s === 'running') running++
    else if (s === 'failed') failed.push(i)
  }
  const exitCode = failed.length === 1 ? exitCodeOf(failed[0]) : undefined
  return { waiting, running, failed: failed.length, ...(exitCode ? { exitCode } : {}) }
}

/** Codex records the exit code; Claude's failed tool result reads "Exit code 255". */
function exitCodeOf(i: TimelineItem): string | undefined {
  return i.event.technical?.exitCode ?? /^(?:Error: )?Exit code (-?\d+)/.exec(i.event.output ?? '')?.[1]
}

/**
 * Markup the CLI or terminal puts into a question's text, removed where it is shown as a title or in
 * Chinese: "[Image #3]" markers (the pictures are shown separately) and the <pasted_content …> wrapper
 * some terminals put around pasted text (the pasted text itself stays).
 */
export function withoutImageMarkers(s: string): string {
  return s
    .replace(/\[Image #\d+\]\s*/g, '')
    .replace(/<\/?pasted_content\b[^>]*>\s*/g, '')
    .trim()
}
