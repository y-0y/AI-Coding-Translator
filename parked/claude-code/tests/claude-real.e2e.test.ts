// Real Claude Code CLI → generated --settings → hook server → mapper.
// Opt-in (uses the user's Claude account): set ACT_REAL_CLI=1.
// Uses `claude -p` (non-interactive); the interactive Windows Terminal path is verified manually.
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { prepareLaunch, resolveClaude } from '../../src/main/sources/claude-launcher'
import { ClaudeHookMapper } from '../../src/main/sources/claude-mapper'
import { startHookServer } from '../../src/main/sources/hook-server'
import type { TimelineItem } from '../../src/shared/types'

const run = promisify(execFile)
const root = path.join(os.tmpdir(), `act-e2e-${process.pid}`)

describe.runIf(process.env.ACT_REAL_CLI === '1')('real Claude Code session', () => {
  afterAll(() => fs.rm(root, { recursive: true, force: true }))

  it('produces a live Chinese timeline from real hooks', { timeout: 240_000 }, async () => {
    const cli = await resolveClaude()
    expect(cli).not.toBeNull()

    const project = path.join(root, '测试 项目')
    await fs.mkdir(path.join(project, 'src'), { recursive: true })
    await fs.writeFile(path.join(project, 'src', 'validate.js'), 'export function isEmail(s) {\n  return s.includes("@")\n}\n')

    const mapper = new ClaudeHookMapper('e2e')
    const arrivals: Array<{ at: number; event: string; changed: number }> = []
    const server = await startHookServer((_token, payload) => {
      const changed = mapper.handle(payload)
      arrivals.push({ at: Date.now(), event: String((payload as Record<string, unknown>).hook_event_name), changed: changed.length })
    })
    const token = 'e2e_token_0123456789abcdef'
    const prepared = await prepareLaunch(path.join(root, 'session'), project, cli!.path, server.urlFor(token))

    const prompt =
      'Search this project for the isEmail function, read the file that defines it, run the shell command: node --version. ' +
      'then create a new file notes.txt containing the word ok. Finally reply with one short sentence.'
    const started = Date.now()
    await run('cmd.exe', ['/d', '/s', '/c', `""${cli!.path}" -p "${prompt}" --settings "${prepared.settingsPath}" --model haiku"`], {
      cwd: project,
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 200_000
    }).catch((e: { code?: number; stderr?: string }) => console.log('claude exited', e.code, e.stderr)) // -p may exit non-zero on denials; the timeline is what we check.
    const finished = Date.now()
    await new Promise((r) => setTimeout(r, 300))
    await server.close()

    const items: TimelineItem[] = mapper.snapshot()
    const tools = items.filter((i) => i.event.toolName)
    const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')

    // Report for the test log (docs/TEST_REPORT.md is written from this output).
    console.log(JSON.stringify({
      cli: cli!.version,
      durationMs: finished - started,
      events: arrivals.map((a) => `${a.at - started}ms ${a.event}`),
      timeline: items.map((i) => `[${i.event.kind}/${i.event.executionState}] ${zh(i) || i.event.originalText.slice(0, 80)}`)
    }, null, 2))

    // Continuous: tool cards arrived before the final answer.
    const firstTool = arrivals.find((a) => a.event === 'PreToolUse')
    const stop = arrivals.find((a) => a.event === 'Stop')
    expect(firstTool && stop && firstTool.at < stop.at).toBe(true)
    expect(tools.length).toBeGreaterThanOrEqual(3)

    // Technical content verbatim (I3).
    const bash = tools.find((i) => i.event.toolName === 'Bash' || i.event.toolName === 'PowerShell')
    expect(bash?.event.technical?.command).toContain('node --version')

    // The write needs permission; -p cannot grant it, so it must never appear as written (I4).
    const write = tools.find((i) => i.event.toolName === 'Write')
    if (write) {
      expect(write.event.executionState).not.toBe('completed')
      expect(zh(write)).not.toMatch(/^已写入/)
    }
    await expect(fs.access(path.join(project, 'notes.txt'))).rejects.toThrow()

    expect(items.some((i) => i.event.kind === 'final')).toBe(true)
  })
})
