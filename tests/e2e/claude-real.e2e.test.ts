// Real Claude Code, INTERACTIVE TUI (as the app runs it), with the production hook receiver,
// --settings file and ClaudeSource. Opt-in (uses the user's Claude quota): ACT_REAL_CLI=1
//
// Test-only flags: --model haiku (cheaper) and --permission-mode default (stricter than the user's
// auto mode, so a real approval prompt appears). The app itself only adds --settings.
// The project folder is created inside Desktop\translate (already trusted), so no trust prompt has to
// be answered and ~/.claude.json is not modified; the test stops if a trust prompt appears anyway.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { prepareClaudeLaunch, resolveClaude } from '../../src/main/sources/claude/claude-launcher'
import { ClaudeSource } from '../../src/main/sources/claude/claude-source'
import { startHookServer } from '../../src/main/sources/claude/hook-server'
import type { TimelineItem } from '../../src/shared/types'
import { sleep, startTui, submit, type TuiDriver } from './tui-driver'

const root = path.join('C:\\Users\\27837\\Desktop\\translate', `act-claude-e2e-${process.pid}`)
const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')

/** The test runs inside a Claude Code session: do not leak its markers into the child CLI. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE')) delete env[k]
  return env
}

describe.runIf(process.env.ACT_REAL_CLI === '1')('real interactive Claude Code session', () => {
  let tui: TuiDriver | undefined
  afterAll(async () => {
    tui?.kill()
    await sleep(1500)
    await fs.rm(root, { recursive: true, force: true }).catch(() => {})
    // Claude stores a transcript per project folder; remove only the one this test run created.
    const projects = path.join(os.homedir(), '.claude', 'projects')
    for (const name of await fs.readdir(projects).catch(() => [] as string[])) {
      if (name.includes(`act-claude-e2e-${process.pid}`)) await fs.rm(path.join(projects, name), { recursive: true, force: true })
    }
  })

  it('live Chinese timeline, approval wait + user denial, and the CLI keeps working when the app is gone', { timeout: 300_000 }, async () => {
    const cli = (await resolveClaude())!
    expect(cli).not.toBeNull()
    const project = path.join(root, '测试 项目')
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(path.join(project, 'hello.txt'), 'first line: hello claude\nsecond line\n')

    const events: Array<{ at: number; name: string }> = []
    const t0 = Date.now()
    const source = new ClaudeSource('e2e', () => {})
    const server = await startHookServer((_token, payload) => {
      events.push({ at: Date.now() - t0, name: String((payload as Record<string, unknown>).hook_event_name) })
      source.handle(payload)
    })
    const token = 'e2e_claude_token_0123456789'
    const prepared = await prepareClaudeLaunch(path.join(root, 'app-data'), project, cli.path, server.urlFor(token))

    tui = startTui(cli.path, ['--settings', prepared.settingsPath, '--model', 'haiku', '--permission-mode', 'default'], project, cleanEnv())
    for (let i = 0; i < 30 && !/❯/.test(tui.visible()); i++) await sleep(1000)
    if (/trust/i.test(tui.visible())) throw new Error('Unexpected folder-trust prompt; not answering it (would modify ~/.claude.json)')
    expect(tui.visible()).toMatch(/❯/)
    expect(source.link).toBe('joining') // launched, nothing submitted yet

    expect(await submit(tui, 'Read hello.txt, then run the shell command: node --version, then create a new file notes.txt containing the word ok. Reply in one short English sentence.')).toBe(true)

    // Wait for the approval to reach OUR timeline, then deny in the TUI like a user would.
    const items = (): TimelineItem[] => source.mapper.snapshot()
    for (let i = 0; i < 120 && !items().some((x) => x.event.executionState === 'waiting-user'); i++) await sleep(1000)
    const approvalAt = Date.now() - t0
    const tuiAtApproval = tui.visible()
    const waiting = items().find((x) => x.event.executionState === 'waiting-user')
    expect(waiting).toBeDefined()
    tui.write('\x1b') // Esc = No
    // Claude sends no hook for a denial: the app learns it from the transcript.
    const deniedId = waiting!.event.id
    const deniedAt = Date.now()
    for (let i = 0; i < 40 && source.mapper.get(deniedId)?.event.executionState !== 'cancelled'; i++) await sleep(250)
    const deniedShownAfterMs = Date.now() - deniedAt
    await sleep(1000)

    const snapshot = items()
    console.log(JSON.stringify({
      cli: cli.version,
      approvalAtMs: approvalAt,
      deniedShownAfterMs,
      events: events.map((e) => `${e.at}ms ${e.name}`),
      tuiAtApproval: tuiAtApproval.split(/\r?\n/).filter((l) => l.trim()).slice(-14),
      timeline: snapshot.map((x) => `[${x.event.kind}/${x.event.executionState}] ${zh(x) || x.event.originalText.slice(0, 90)}`)
    }, null, 2))

    expect(source.link).toBe('connected')
    // The question is a real turn (rendered as the bilingual bubble).
    expect(snapshot.some((x) => x.event.kind === 'turn' && x.event.upstreamId && x.event.originalText.includes('hello.txt'))).toBe(true)
    // Tool cards appeared before the turn ended, with technical content verbatim (I3).
    expect(snapshot.some((x) => x.event.toolName === 'Read' && x.event.executionState === 'completed' && (x.event.technical?.path ?? '').endsWith('hello.txt'))).toBe(true)
    // Whatever Claude asked approval for (the command or the write — it varies by run), the user denied
    // it: shown as denied (from the transcript), the turn as interrupted, nothing left waiting, and the
    // file was not written (I4).
    const denied = source.mapper.get(deniedId)!
    expect(denied.event.executionState).toBe('cancelled')
    expect(zh(denied)).toMatch(/^已拒绝：/)
    expect(deniedShownAfterMs).toBeLessThan(5000)
    expect(snapshot.some((x) => x.event.executionState === 'waiting-user')).toBe(false)
    expect(snapshot.find((x) => x.event.kind === 'turn' && x.event.upstreamId)!.event.executionState).toBe('cancelled')
    expect(source.mapper.activity).toBe('idle')
    await expect(fs.access(path.join(project, 'notes.txt'))).rejects.toThrow()

    // I1: the app disappears (hook receiver closed) -> the CLI must keep working normally.
    await server.close()
    const before = events.length
    expect(await submit(tui, 'Do not use any tools. Reply with exactly: STILL-OK')).toBe(true)
    for (let i = 0; i < 60 && !/STILL-OK/.test(tui.visible().split('Reply with exactly: STILL-OK').pop() ?? ''); i++) await sleep(1000)
    console.log('--- TUI after app is gone ---\n' + tui.visible().split(/\r?\n/).filter((l) => l.trim()).slice(-8).join('\n'))
    expect(tui.visible().split('Reply with exactly: STILL-OK').pop()).toContain('STILL-OK')
    expect(events.length).toBe(before) // nothing delivered to a closed receiver
  })
})
