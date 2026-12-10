// `codex queue` invocation with a fake npm-style Codex install: the message must arrive byte-identical
// (no shell: cmd.exe would reinterpret " % & ^), and results/errors must be parsed.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codexRunnerFor, queueArgs, queueMessage } from '../../src/main/sources/codex/codex-queue'

const root = path.join(os.tmpdir(), `act-queue-test-${process.pid}`)
const npmDir = path.join(root, 'npm 目录')
const record = path.join(root, 'argv.json')
const THREAD = '01a1a200-8683-7332-9b1f-e6530713216f'

describe('codex queue runner', () => {
  beforeAll(async () => {
    const binDir = path.join(npmDir, 'node_modules', '@openai', 'codex', 'bin')
    await fs.mkdir(binDir, { recursive: true })
    await fs.writeFile(path.join(npmDir, 'codex.cmd'), '@echo off\r\nexit /b 99\r\n') // must never be used
    // Fake codex.js: records argv, mimics the real success / error output.
    await fs.writeFile(
      path.join(binDir, 'codex.js'),
      `const fs = require('fs')
const args = process.argv.slice(2)
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(args))
if (args.includes('--thread') && args[args.indexOf('--thread') + 1].startsWith('dead')) {
  console.error("Error: No active session found matching 'dead'.")
  process.exit(1)
}
console.log('Queued message q-123 for thread ' + args[args.indexOf('--thread') + 1] + '.')
`
    )
  })
  afterAll(() => fs.rm(root, { recursive: true, force: true }))

  it('runs the npm launcher script with Node directly (no cmd.exe)', () => {
    const r = codexRunnerFor(path.join(npmDir, 'codex.cmd'), process.execPath)!
    expect(r.command).toBe(process.execPath)
    expect(r.prefixArgs[0]).toBe(path.join(npmDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
    expect(codexRunnerFor('C:\\x\\codex.exe')).toEqual({ command: 'C:\\x\\codex.exe', prefixArgs: [] })
    expect(codexRunnerFor(path.join(root, 'missing', 'codex.cmd'))).toBeNull()
  })

  it('delivers tricky text byte-identically as a single --message= argument', async () => {
    const runner = codexRunnerFor(path.join(npmDir, 'codex.cmd'), process.execPath)!
    const message = '-n starts with a dash; "quotes" 100% & ^caret | pipe > redirect\nsecond line 中文 ✓ `code` $HOME %PATH%'
    const r = await queueMessage(runner, THREAD, message)
    expect(r).toEqual({ ok: true, queuedId: 'q-123' })
    const argv = JSON.parse(await fs.readFile(record, 'utf8'))
    expect(argv).toEqual(queueArgs(THREAD, message))
    expect(argv.at(-1)).toBe(`--message=${message}`)
    expect(argv).toContain('unix://')
  })

  it('reports Codex errors', async () => {
    const runner = codexRunnerFor(path.join(npmDir, 'codex.cmd'), process.execPath)!
    const r = await queueMessage(runner, 'deadbeef-0000', 'hi')
    expect(r).toEqual({ ok: false, error: "Error: No active session found matching 'dead'." })
  })

  it('validates thread id and message before running anything', async () => {
    const runner = { command: 'C:\\nonexistent\\codex.exe', prefixArgs: [] }
    expect((await queueMessage(runner, 'bad id; rm -rf', 'hi')).ok).toBe(false)
    expect((await queueMessage(runner, THREAD, '   ')).ok).toBe(false)
    expect((await queueMessage(runner, THREAD, 'a\u0000b')).ok).toBe(false)
  })
})
