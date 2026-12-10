import fs from 'node:fs/promises'
import path from 'node:path'

const TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.ts', '.js', '.py', '.css', '.html', '.yaml', '.yml', '.toml', '.log', '.csv'])

export function canCopyContent(file: string): boolean {
  const ext = path.extname(file).toLowerCase()
  return TEXT_EXTENSIONS.has(ext) || ext === '.docx'
}

export async function readCopyContent(file: string): Promise<string> {
  if (path.extname(file).toLowerCase() === '.docx') {
    const mammoth = await import('mammoth')
    return (await mammoth.extractRawText({ buffer: await fs.readFile(file) })).value
  }
  return fs.readFile(file, 'utf8')
}
