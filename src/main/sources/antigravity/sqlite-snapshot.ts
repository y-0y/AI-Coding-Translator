import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

export class SnapshotChanged extends Error {}

async function fileState(file: string): Promise<{ key: string; hasWal: boolean }> {
  const [db, wal] = await Promise.all([
    fs.stat(file, { bigint: true }),
    fs.stat(file + '-wal', { bigint: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return undefined
    })
  ])
  const signature = (stat: typeof db): string => `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
  return { key: signature(db) + (wal ? ':' + signature(wal) : ''), hasWal: !!wal?.size }
}

function querySnapshot<T>(file: string, query: (db: DatabaseSync) => T, immutable: boolean): T {
  const uri = pathToFileURL(file)
  if (immutable) uri.searchParams.set('immutable', '1')
  const db = new DatabaseSync(uri, { readOnly: true })
  try {
    return query(db)
  } finally {
    db.close()
  }
}

/**
 * SQLite may create WAL sidecars or update the WAL index even on a read-only connection.
 * Use immutable mode directly only for checkpointed databases. SQLite sees committed WAL
 * frames on a private copy without acquiring locks or touching sidecars at the source.
 */
export async function readSqliteSnapshot<T>(
  file: string,
  query: (db: DatabaseSync) => T,
  knownKey?: string
): Promise<{ key: string; value?: T }> {
  const before = await fileState(file)
  if (!before.hasWal) {
    if (before.key === knownKey) return { key: before.key }
    const value = querySnapshot(file, query, true)
    if ((await fileState(file)).key !== before.key) throw new SnapshotChanged()
    return { key: before.key, value }
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'act-sqlite-'))
  try {
    const copy = path.join(dir, 'snapshot.db')
    await fs.copyFile(file, copy)
    await fs.copyFile(file + '-wal', copy + '-wal')
    if ((await fileState(file)).key !== before.key) throw new SnapshotChanged()
    return { key: before.key, value: querySnapshot(copy, query, false) }
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
