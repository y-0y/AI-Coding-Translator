import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readClaudeBackgroundOutput } from '../../src/main/sources/claude/background-output'

it('reads a bounded output tail from a Claude task path and rejects unrelated files', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'act-background-'))
  const tempDirectory = vi.spyOn(os, 'tmpdir').mockReturnValue(tmp)
  try {
    const folder = path.join(tmp, 'claude', 'hash', 'instance', 'tasks')
    await fs.mkdir(folder, { recursive: true })
    const output = path.join(folder, 'b1.output')
    await fs.writeFile(output, '中'.repeat(65536) + '\x1b[32mPASS\x1b[0m')
    const result = await readClaudeBackgroundOutput('C:/project', 'thread-1', 'b1', output)
    expect(result?.truncated).toBe(true)
    expect(result?.text).toMatch(/^中+PASS$/)
    expect(await readClaudeBackgroundOutput('C:/project', 'thread-1', 'b2', output)).toBeNull()
    const unrelated = path.join(tmp, 'b1.output')
    await fs.writeFile(unrelated, 'unrelated')
    expect(await readClaudeBackgroundOutput('C:/project', 'thread-1', 'b1', unrelated)).toBeNull()
  } finally {
    tempDirectory.mockRestore()
    await fs.rm(tmp, { recursive: true, force: true })
  }
})
