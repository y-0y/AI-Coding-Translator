import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { canCopyContent, readCopyContent } from '../../src/main/sessions/file-actions'

it('copies text files and does not offer binary files as plain text', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'act-file-action-'))
  const file = path.join(dir, '说明.md')
  try {
    await fs.writeFile(file, '# 中文\n内容', 'utf8')
    expect(canCopyContent(file)).toBe(true)
    expect(await readCopyContent(file)).toBe('# 中文\n内容')
    expect(canCopyContent(path.join(dir, 'report.docx'))).toBe(true)
    expect(canCopyContent(path.join(dir, 'report.pdf'))).toBe(false)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
