import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const OUTPUT_LIMIT = 64 * 1024

/** Read only the known task's output file under Claude's temp directory. */
export async function readClaudeBackgroundOutput(projectDir: string, threadId: string, taskId: string, reportedFile?: string): Promise<{ text: string; truncated: boolean } | null> {
  if (!/^[a-z\d-]+$/i.test(threadId) || !/^[a-z\d]+$/i.test(taskId)) return null
  const folder = projectDir.replace(/[^a-z\d-]/gi, '-')
  const root = path.join(os.tmpdir(), 'claude')
  const candidate = reportedFile ?? path.join(root, folder, threadId, 'tasks', taskId + '.output')
  const parts = path.relative(root, candidate).split(path.sep)
  if (!path.isAbsolute(candidate) || parts.length !== 4 || !parts.slice(0, 2).every((part) => /^[a-z\d-]+$/i.test(part)) || parts[2] !== 'tasks' || parts[3] !== taskId + '.output') return null
  const file = await fs.realpath(candidate).catch(() => null)
  if (!file) return null
  const realRoot = await fs.realpath(root)
  const relative = path.relative(realRoot, file)
  if (path.isAbsolute(relative) || relative.startsWith('..') || path.basename(file) !== taskId + '.output') return null
  const handle = await fs.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) return null
    const start = Math.max(0, stat.size - OUTPUT_LIMIT)
    const buffer = Buffer.alloc(stat.size - start)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
    let offset = 0
    while (start && offset < bytesRead && (buffer[offset] & 0xc0) === 0x80) offset++
    return { text: buffer.subarray(offset, bytesRead).toString('utf8').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ''), truncated: start > 0 }
  } finally {
    await handle.close()
  }
}
