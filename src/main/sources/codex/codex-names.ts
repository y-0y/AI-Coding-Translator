// Session names Codex keeps in $CODEX_HOME/session_index.jsonl ({ id, thread_name, updated_at } per line,
// appended on every rename; the last line for an id wins). Written by Codex itself — the desktop app's
// auto titles, `/rename`, and this app's rename (thread/name/set). Read-only here; re-read only when changed.
import fs from 'node:fs/promises'
import path from 'node:path'

let cache: { file: string; mtimeMs: number; size: number; names: Map<string, string> } | undefined

export async function readCodexNames(codexHome: string): Promise<Map<string, string>> {
  const file = path.join(codexHome, 'session_index.jsonl')
  const st = await fs.stat(file).catch(() => null)
  if (!st) return new Map()
  if (cache && cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.names
  const names = new Map<string, string>()
  for (const line of (await fs.readFile(file, 'utf8').catch(() => '')).split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as { id?: unknown; thread_name?: unknown }
      if (typeof r.id !== 'string') continue
      if (typeof r.thread_name === 'string' && r.thread_name.trim()) names.set(r.id, r.thread_name.trim())
      else names.delete(r.id)
    } catch {
      // a line being written: ignored until the next read
    }
  }
  cache = { file, mtimeMs: st.mtimeMs, size: st.size, names }
  return names
}
