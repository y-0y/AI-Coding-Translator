// Log mode against the REAL CLIs started the way another program (Pebrel, Orca, a plain terminal)
// starts them: plain `codex` (its own in-process server, not the shared daemon) and plain `claude`
// (no --settings, no hooks). The app finds them only through their session files.
// Opt-in (uses the user's Codex / Claude quota): ACT_REAL_CLI=1 npx vitest run tests/e2e/log-mode
//
// Test-only overrides: Codex model_reasoning_effort="low"; Claude --model haiku and
// --permission-mode default (stricter than auto, so a real approval prompt appears).
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { resolveClaude } from '../../src/main/sources/claude/claude-launcher'
import { resolveCodex } from '../../src/main/sources/codex/codex-launcher'
import { samePath } from '../../src/main/sources/codex/thread-binding'
import { defaultLogHomes, listLogSessions, type JsonlLogEntry } from '../../src/main/sources/logs/log-discovery'
import { LogSource } from '../../src/main/sources/logs/log-source'
import type { TimelineItem } from '../../src/shared/types'
import { sleep, startTui, submit, type TuiDriver } from './tui-driver'

const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')
const show = (items: TimelineItem[]): string[] => items.map((x) => `[${x.event.kind}/${x.event.executionState}] ${zh(x) || x.event.originalText.slice(0, 90)}`)

type ExistingCliEntry = Exclude<JsonlLogEntry, { agent: 'pi' }>
async function discover(agent: ExistingCliEntry['agent'], project: string): Promise<ExistingCliEntry> {
  for (let i = 0; i < 60; i++) {
    const e = (await listLogSessions(defaultLogHomes())).find((x): x is ExistingCliEntry => x.agent === agent && samePath(x.cwd, project))
    if (e) return e
    await sleep(1000)
  }
  throw new Error(`no ${agent} session file found for ${project}`)
}

async function waitFor(check: () => boolean, seconds: number): Promise<void> {
  for (let i = 0; i < seconds * 2 && !check(); i++) await sleep(500)
}

describe.runIf(process.env.ACT_REAL_CLI === '1')('log mode with real CLIs started outside the app', () => {
  const tuis: TuiDriver[] = []
  const sources: LogSource[] = []
  const codexRoot = path.join(os.tmpdir(), `act-log-e2e-${process.pid}`)
  // Inside Desktop\translate (already trusted by Claude): no trust prompt, ~/.claude.json untouched.
  const claudeRoot = path.join('C:\\Users\\27837\\Desktop\\translate', `act-claude-log-e2e-${process.pid}`)
  afterAll(async () => {
    sources.forEach((s) => s.stop())
    tuis.forEach((t) => t.kill())
    await sleep(1500)
    await fs.rm(codexRoot, { recursive: true, force: true }).catch(() => {})
    await fs.rm(claudeRoot, { recursive: true, force: true }).catch(() => {})
    const projects = path.join(os.homedir(), '.claude', 'projects')
    for (const name of await fs.readdir(projects).catch(() => [] as string[])) {
      if (name.includes(`act-claude-log-e2e-${process.pid}`)) await fs.rm(path.join(projects, name), { recursive: true, force: true })
    }
  })

  it('plain `codex` (not on the shared daemon): history and live turns from the rollout file', { timeout: 300_000 }, async () => {
    const cli = (await resolveCodex())!
    const project = path.join(codexRoot, '测试 项目')
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(path.join(project, 'validate.js'), 'export function isEmail(s) {\n  return s.includes("@")\n}\n')

    const tui = startTui(cli.path, ['-c', 'model_reasoning_effort="low"'], project)
    tuis.push(tui)
    // Without the shared daemon the "Hooks need review" dialog can appear ~1 s AFTER the input box:
    // wait until the input box has been shown for 3 s in a row.
    for (let i = 0, calm = 0; i < 40 && calm < 3; i++) {
      const screen = tui.visible()
      if (/Hooks need review/.test(screen)) {
        tui.write('\x1b') // skip: does not change hook trust
        calm = 0
      } else calm = /Ask Codex to do anything/.test(screen) ? calm + 1 : 0
      await sleep(1000)
    }
    expect(tui.visible()).toMatch(/Ask Codex to do anything/)
    expect(await submit(tui, 'Read validate.js and describe it in one short sentence. Do not modify any files.')).toBe(true)

    const entry = await discover('codex', project).catch((err) => {
      console.log('--- Codex TUI ---\n' + tui.visible())
      throw err
    })
    const updates: TimelineItem[][] = []
    const source = new LogSource('e2e-codex', entry, (items) => updates.push(items))
    sources.push(source)
    await source.start()
    const items = (): TimelineItem[] => source.mapper.snapshot()
    const turnsDone = (n: number) => items().filter((x) => x.event.kind === 'turn' && x.event.finalized).length >= n
    await waitFor(() => turnsDone(1), 120)

    const historyUpdates = updates.length
    expect(await submit(tui, 'Now run the command: node --version and reply with the version only.')).toBe(true)
    await waitFor(() => turnsDone(2), 120)
    const snapshot = items()
    console.log(JSON.stringify({ cli: cli.version, entry: { ...entry, file: path.basename(entry.file) }, timeline: show(snapshot), tui: tui.visible().split(/\r?\n/).filter((l) => l.trim()).slice(-10) }, null, 2))

    expect(entry.origin).toBe('codex-tui')
    expect(source.link).toBe('connected')
    const turns = snapshot.filter((x) => x.event.kind === 'turn' && x.event.upstreamId)
    expect(turns.map((t) => t.event.originalText)).toEqual([expect.stringContaining('validate.js'), expect.stringContaining('node --version')])
    expect(turns.every((t) => t.event.executionState === 'completed')).toBe(true)
    expect(snapshot.some((x) => (x.event.technical?.path ?? x.event.technical?.command ?? '').includes('validate.js'))).toBe(true)
    const node = snapshot.find((x) => x.event.technical?.command?.includes('node --version'))
    expect(node?.event.executionState).toBe('completed')
    expect(node?.event.output).toMatch(/v\d+\./)
    expect(snapshot.filter((x) => x.event.kind === 'final')).toHaveLength(2)
    expect(snapshot.some((x) => x.event.kind === 'unknown')).toBe(false)
    expect(updates.length).toBeGreaterThan(historyUpdates) // the second turn arrived live
    expect(source.mapper.activity).toBe('idle')
  })

  it('plain `claude` (no hooks): answer, then a denied command and the interrupt, from the transcript', { timeout: 300_000 }, async () => {
    const cli = (await resolveClaude())!
    const project = path.join(claudeRoot, '测试 项目')
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(path.join(project, 'hello.txt'), 'first line: hello claude\nsecond line\n')
    const env = { ...process.env }
    for (const k of Object.keys(env)) if (k.startsWith('CLAUDE')) delete env[k] // the test itself runs inside Claude Code

    const tui = startTui(cli.path, ['--model', 'haiku', '--permission-mode', 'default'], project, env)
    tuis.push(tui)
    for (let i = 0; i < 30 && !/❯/.test(tui.visible()); i++) await sleep(1000)
    if (/trust/i.test(tui.visible())) throw new Error('Unexpected folder-trust prompt; not answering it (would modify ~/.claude.json)')
    expect(await submit(tui, 'Read hello.txt and describe it in one short English sentence.')).toBe(true)

    const entry = await discover('claude', project)
    const source = new LogSource('e2e-claude', entry, () => {})
    sources.push(source)
    await source.start()
    const items = (): TimelineItem[] => source.mapper.snapshot()
    await waitFor(() => items().some((x) => x.event.kind === 'final'), 120)
    const afterFirst = show(items())

    // A file write asks for approval in default mode (which commands ask depends on the user's allow rules).
    expect(await submit(tui, 'Create a new file notes.txt containing the word ok.')).toBe(true)
    // While Claude asks for approval, the transcript has the call but not the open prompt.
    await waitFor(() => /Do you want/.test(tui.visible()), 90)
    expect(tui.visible()).toMatch(/Do you want/)
    await sleep(1500)
    const atApproval = show(items())
    tui.write('\x1b') // Esc = No
    await waitFor(() => items().some((x) => x.event.executionState === 'cancelled' && x.event.kind !== 'turn'), 20)
    await sleep(1000)
    const snapshot = items()
    console.log(JSON.stringify({ cli: cli.version, entry: { ...entry, file: path.basename(entry.file) }, afterFirst, atApproval, timeline: show(snapshot) }, null, 2))

    expect(entry.origin).toBe('cli')
    const turns = snapshot.filter((x) => x.event.kind === 'turn' && x.event.upstreamId)
    expect(turns.map((t) => t.event.originalText)).toEqual([expect.stringContaining('hello.txt'), expect.stringContaining('notes.txt')])
    expect(turns[0].event.executionState).toBe('completed')
    expect(snapshot.some((x) => x.event.toolName === 'Read' && x.event.executionState === 'completed')).toBe(true)
    expect(snapshot.find((x) => x.event.kind === 'final')?.event.parentId).toBe(turns[0].event.id)
    const denied = snapshot.find((x) => x.event.executionState === 'cancelled' && x.event.kind !== 'turn')
    expect(zh(denied!)).toMatch(/^已拒绝：/)
    expect(turns[1].event.executionState).toBe('cancelled')
    expect(snapshot.every((x) => x.event.source === 'claude-transcript')).toBe(true)
    expect(source.mapper.activity).toBe('idle')
    await expect(fs.access(path.join(project, 'notes.txt'))).rejects.toThrow()
  })
})
