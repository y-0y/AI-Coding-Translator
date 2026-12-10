import fs from 'node:fs'
import path from 'node:path'

/** Reads a JSONL fixture from tests/fixtures/<dir>/<name>. */
export function loadFixture(dir: string, name: string): Record<string, unknown>[] {
  const file = path.join(__dirname, 'fixtures', dir, name)
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
}
