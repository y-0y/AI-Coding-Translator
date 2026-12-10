// Runs the generated launch-codex.cmd for real through cmd.exe, with a fake CLI that records
// its working directory and arguments. Verifies quoting for Chinese, spaces, % and ; in paths.
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { prepareCodexLaunch } from '../../src/main/sources/codex/codex-launcher'

const run = promisify(execFile)
const root = path.join(os.tmpdir(), `act-launch-test-${process.pid}`)

describe.runIf(process.platform === 'win32')('generated Codex launch script (real cmd.exe)', () => {
  afterAll(() => fs.rm(root, { recursive: true, force: true }))

  it('starts the CLI in the project dir attached to the shared daemon, preserving tricky paths', async () => {
    const projectDir = path.join(root, '中文 项目;a 100%x')
    const binDir = path.join(root, 'fake bin')
    const record = path.join(root, 'record.txt')
    await fs.mkdir(projectDir, { recursive: true })
    await fs.mkdir(binDir, { recursive: true })
    const fakeCli = path.join(binDir, 'codex.cmd')
    await fs.writeFile(fakeCli, `@echo off\r\n>"${record}" echo CWD=%CD%\r\n>>"${record}" echo ARGS=%*\r\n`, 'utf8')

    const prepared = await prepareCodexLaunch(path.join(root, 'session'), projectDir, fakeCli)
    await run('cmd.exe', ['/d', '/c', prepared.scriptPath], { windowsHide: true })

    const out = await fs.readFile(record, 'utf8')
    expect(out).toContain(`CWD=${projectDir}`)
    expect(out).toContain('ARGS="--remote" "unix://"')
  })
})
