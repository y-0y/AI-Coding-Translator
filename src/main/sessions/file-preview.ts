import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function resolvePreviewPath(project: string, target: string, baseFile?: string): string {
  const address = target.split('#')[0]
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) && !/^[a-z]:[\\/]/i.test(address) && !/^file:/i.test(address)) {
    throw new Error('此链接不是本地文件')
  }
  const name = /^file:/i.test(address) ? fileURLToPath(address) : decodeURIComponent(address)
  // Codex Markdown links can use /C:/… for a Windows absolute path.
  const local = process.platform === 'win32' ? name.replace(/^\/(?=[a-z]:[\\/])/i, '') : name
  return path.resolve(baseFile ? path.dirname(baseFile) : project, local)
}

/**
 * Directory relative targets resolve against. A file dropped onto the window (absolute path) or a link inside
 * an already previewed document needs no open session; a relative link from the timeline does.
 */
export function previewRoot(project: string | undefined, target: string, baseFile?: string): string | undefined {
  if (project) return project
  if (baseFile) return path.dirname(baseFile)
  return path.isAbsolute(target) ? path.dirname(target) : undefined
}
