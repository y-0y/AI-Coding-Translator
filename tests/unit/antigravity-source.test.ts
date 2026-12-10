import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AntigravitySource, listAntigravityEntries } from '../../src/main/sources/antigravity/antigravity-source'
import * as snapshot from '../../src/main/sources/antigravity/sqlite-snapshot'
import type { TimelineItem } from '../../src/shared/types'

const ID = '6302fc05-b511-4eb9-8cb3-614001a82b31'
const varint = (n: number): number[] => n < 128 ? [n] : [n % 128 + 128, ...varint(Math.floor(n / 128))]
function bytes(field: number, content: string | number[]): number[] {
  const value = typeof content === 'string' ? [...Buffer.from(content)] : content
  return [...varint(field * 8 + 2), ...varint(value.length), ...value]
}

describe('Antigravity read-only local sessions', () => {
  let root: string
  let profile: string
  let db: DatabaseSync
  let summary: DatabaseSync
  let source: AntigravitySource | undefined
  let stamp: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'act-agy-test-'))
    profile = path.join(root, 'antigravity-cli')
    const home = profile
    await fs.mkdir(path.join(home, 'conversations'), { recursive: true })
    db = new DatabaseSync(path.join(home, 'conversations', ID + '.db'))
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_format INTEGER, metadata BLOB, step_payload BLOB)')
    summary = new DatabaseSync(path.join(home, 'conversation_summaries.db'))
    summary.exec(`PRAGMA journal_mode=WAL; CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT,
      workspace_uris TEXT, status TEXT, last_modified_time TEXT, app_data_dir TEXT, nesting_depth INTEGER, parent_conversation_id TEXT, killed INTEGER)`)
    stamp = new Date().toISOString()
    summary.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, 0)')
      .run(ID, 'Fixture title', 'Fixture preview', '[]', 'CASCADE_RUN_STATUS_RUNNING', stamp, 'antigravity-cli')
  })

  afterEach(async () => {
    await source?.stop()
    source = undefined
    vi.useRealTimers()
    db.close()
    summary.close()
    await fs.rm(root, { recursive: true, force: true })
  })

  async function sourceFiles(): Promise<Array<[string, string]>> {
    const files = await fs.readdir(profile, { withFileTypes: true, recursive: true })
    return Promise.all(files.filter(file => file.isFile()).map(async file => {
      const absolute = path.join(file.parentPath, file.name)
      return [path.relative(profile, absolute), createHash('sha256').update(await fs.readFile(absolute)).digest('hex')]
    }))
  }

  it('uses summary status and reads visible conversation records while a separate writer holds the WAL', async () => {
    const add = db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?)')
    add.run(0, 14, 3, 0, null, Buffer.from(bytes(19, [...bytes(2, 'Visible question'), ...bytes(12, 'PRIVATE CONFIG')])))
    add.run(1, 15, 3, 0, null, Buffer.from(bytes(20, [...bytes(3, 'PRIVATE THINKING'), ...bytes(16, 'RAW THINKING'), ...bytes(7, [...bytes(1, 't1'), ...bytes(2, 'view_file')])])))
    add.run(2, 132, 1, 0, Buffer.from(bytes(4, [...bytes(1, 't1'), ...bytes(2, 'view_file')])), null)
    add.run(3, 101, 3, 0, null, Buffer.from(bytes(19, bytes(2, 'PRIVATE SYSTEM'))))

    const before = await sourceFiles()
    const entries = await listAntigravityEntries([profile], 0)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ name: 'Fixture title', activity: 'working', agent: 'antigravity', origin: 'CLI' })
    const updates: TimelineItem[][] = []
    vi.useFakeTimers()
    source = new AntigravitySource('reader', entries[0], (items) => updates.push(items))
    await source.start()
    expect(await sourceFiles()).toEqual(before)
    expect(source.mapper.snapshot().map(({ event }) => [event.originalText, event.executionState])).toEqual([['Visible question', 'completed'], ['view_file', 'running']])

    db.prepare('UPDATE steps SET status=3 WHERE idx=2').run()
    add.run(4, 15, 3, 0, null, Buffer.from(bytes(20, bytes(1, 'Visible reply'))))
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(updates.length).toBeGreaterThan(1))
    expect(source.mapper.activity).toBe('working')
    expect(updates.at(-1)?.map(({ event }) => [event.originalText, event.executionState])).toEqual([['view_file', 'completed'], ['Visible reply', 'completed']])
    expect(JSON.stringify(updates)).not.toMatch(/PRIVATE|RAW THINKING/)
    summary.prepare('UPDATE conversation_summaries SET status=? WHERE conversation_id=?').run('CASCADE_RUN_STATUS_IDLE', ID)
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(source?.mapper.activity).toBe('idle'))
  })

  it('shows the original Antigravity command and read path, then updates the command with its saved output', async () => {
    const add = db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?)')
    const call = (id: string, name: string, args: object) =>
      [...bytes(1, id), ...bytes(2, name), ...bytes(3, JSON.stringify(args))]
    const command = 'git status --short -- "src/app.ts"'
    const file = 'C:\\workspace\\src\\app.ts'
    const commandCall = call('cmd', 'run_command', { CommandLine: command, toolSummary: 'PRIVATE TOOL SUMMARY' })
    const readCall = call('read', 'read_file', { Path: file, StartLine: 10, EndLine: 20 })
    const otherCall = call('other', 'other_tool', { CommandLine: 'PRIVATE OTHER COMMAND' })
    const result = (text: string) => Buffer.from(bytes(140, bytes(2, [...bytes(1, text), ...bytes(3, 'PRIVATE RESULT PAYLOAD')])))
    add.run(0, 14, 3, 0, null, Buffer.from(bytes(19, bytes(2, 'Inspect the changes'))))
    add.run(1, 15, 3, 0, null, Buffer.from(bytes(20, [...bytes(7, commandCall), ...bytes(7, readCall), ...bytes(7, otherCall)])))
    add.run(2, 132, 1, 0, Buffer.from(bytes(4, commandCall)), null)
    add.run(3, 132, 3, 0, Buffer.from(bytes(4, readCall)), result('PRIVATE FILE CONTENT'))
    add.run(4, 132, 3, 0, Buffer.from(bytes(4, otherCall)), result('PRIVATE OTHER OUTPUT'))

    const [entry] = await listAntigravityEntries([profile], 0)
    const updates: TimelineItem[][] = []
    vi.useFakeTimers()
    source = new AntigravitySource('tool-reader', entry, (items) => updates.push(items))
    await source.start()
    const events = () => source?.mapper.snapshot().map(item => item.event) ?? []
    const initial = events().find(event => event.upstreamId === 'cmd')
    expect(initial).toMatchObject({ kind: 'command', technical: { command }, executionState: 'running' })
    expect(events().find(event => event.upstreamId === 'read')).toMatchObject({ kind: 'file-operation', technical: { path: file } })
    expect(JSON.stringify(events())).not.toContain('PRIVATE')

    const output = 'Output:\r\n M src/app.ts\r\n'
    db.prepare('UPDATE steps SET status=3, step_payload=? WHERE idx=2').run(result(output))
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(events().find(event => event.upstreamId === 'cmd')).toMatchObject({
      id: initial?.id, technical: { command }, executionState: 'completed', output
    }))
    expect(updates.at(-1)?.map(item => item.event.upstreamId)).toEqual(['cmd'])
    expect(JSON.stringify(events())).not.toContain('PRIVATE')
  })

  it('never creates sidecars in a checkpointed source directory', async () => {
    // Close the original databases, then take the on-disk baseline.
    db.close()
    summary.close()
    const before = await sourceFiles()
    const entries = await listAntigravityEntries([profile], 0)
    source = new AntigravitySource('checkpointed-reader', entries[0], () => {})
    await source.start()
    await source.stop()
    try {
      expect(await sourceFiles()).toEqual(before)
    } finally {
      // Restore handles for the common cleanup.
      db = new DatabaseSync(path.join(profile, 'conversations', ID + '.db'))
      summary = new DatabaseSync(path.join(profile, 'conversation_summaries.db'))
    }
  })

  it('classifies a reply finalized after opening as live for bilingual translation', async () => {
    const add = db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?)')
    add.run(0, 14, 3, 0, null, Buffer.from(bytes(19, bytes(2, 'Fixture task'))))
    add.run(1, 15, 1, 0, null, Buffer.from(bytes(20, bytes(1, 'Partial reply'))))
    const [entry] = await listAntigravityEntries([profile], 0)
    vi.useFakeTimers()
    source = new AntigravitySource('live-reply-reader', entry, () => {})
    await source.start()
    const before = source.mapper.snapshot().at(-1)?.event
    expect(before).toMatchObject({ history: true, finalized: false })
    db.prepare('UPDATE steps SET status=3, step_payload=? WHERE idx=1').run(Buffer.from(bytes(20, bytes(1, 'Final reply'))))
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(source?.mapper.snapshot().at(-1)?.event).toMatchObject({ history: false, finalized: true, originalText: 'Final reply' }))
  })

  it('waits for an in-flight snapshot to finish on close', async () => {
    const [entry] = await listAntigravityEntries([profile], 0)
    const read = snapshot.readSqliteSnapshot
    let captured!: () => void
    let release!: () => void
    const startedRead = new Promise<void>(resolve => { captured = resolve })
    const finishRead = new Promise<void>(resolve => { release = resolve })
    const mocked = vi.spyOn(snapshot, 'readSqliteSnapshot').mockImplementationOnce(async (...args) => {
      captured()
      await finishRead
      return read(...args)
    })
    source = new AntigravitySource('close-reader', entry, () => {})
    const starting = source.start()
    await startedRead
    let closed = false
    const stopping = Promise.resolve(source.stop()).then(() => { closed = true })
    try {
      await Promise.resolve()
      expect(closed).toBe(false)
    } finally {
      release()
      await Promise.all([starting, stopping])
      mocked.mockRestore()
    }
    expect(closed).toBe(true)
  })
})
