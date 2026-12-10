// Markdown export of the visible conversation: original text only, no tool output, no pictures.
import type { TimelineItem } from '../../shared/types'

const STATE: Record<string, string> = {
  running: '进行中',
  'waiting-user': '等待你操作',
  failed: '失败',
  cancelled: '已拒绝/取消',
  unknown: '结果未知'
}

export interface ExportMeta {
  title: string
  agent: string
  projectDir?: string
  exportedAt: number
}

const firstLine = (text: string): string => text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? ''
const pad = (n: number): string => String(n).padStart(2, '0')

/** `YYYY-MM-DD HH:mm` in local time. */
export function stamp(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** One conversation as Markdown: questions, answers and a compact list of the steps between them. */
export function sessionMarkdown(meta: ExportMeta, items: TimelineItem[]): string {
  const out = [
    `# ${meta.title || '未命名会话'}`,
    '',
    `- 来源：${meta.agent}`,
    ...(meta.projectDir ? [`- 项目：${meta.projectDir}`] : []),
    `- 导出时间：${stamp(meta.exportedAt)}`,
    '- 说明：由 AI Coding Translator 只读导出；保留原文，工具输出与图片未包含。',
    '',
    '---'
  ]
  for (const { event } of items) {
    const text = event.originalText.trim()
    if (event.kind === 'turn') {
      if (event.upstreamId && text) out.push('', '## 提问', '', text)
      continue
    }
    if (event.kind === 'message' || event.kind === 'final') {
      if (event.progress || !text) continue
      out.push('', event.kind === 'final' ? '## 回答' : '## 说明', '', text)
      continue
    }
    const label = firstLine(text) || event.toolName || event.kind
    const state = event.executionState !== 'completed' ? `（${STATE[event.executionState] ?? event.executionState}）` : ''
    out.push('', `- ${event.toolName && !label.startsWith(event.toolName) ? `${event.toolName}：${label}` : label}${state}`)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/** A file name the save dialog can suggest: no path separators or characters Windows rejects. */
export function exportFileName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80)
  return `${name || 'session'}.md`
}
