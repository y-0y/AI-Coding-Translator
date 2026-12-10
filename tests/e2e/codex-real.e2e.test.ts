// Real Codex TUI (in a pseudo-terminal) + the app's production observer on the shared daemon.
// Opt-in (uses the user's Codex account): ACT_REAL_CLI=1 npx vitest run tests/e2e
//
// Test-only overrides passed to the TUI (stricter than or independent of user settings, never looser):
//   sandbox_mode="workspace-write"  -> forces an approval request for a write outside the project
//   model_reasoning_effort="low"    -> shorter, cheaper run
// The app itself launches Codex with only `--remote unix://` (see codex-launcher.ts).
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { connectAppServer, ensureDaemon } from '../../src/main/sources/codex/app-server-client'
import { CODEX_TUI_ARGS, resolveCodex } from '../../src/main/sources/codex/codex-launcher'
import { CodexObserver } from '../../src/main/sources/codex/codex-observer'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import { Translator } from '../../src/main/translation/translator'
import type { TimelineItem } from '../../src/shared/types'
import { sleep, startTui, submit, type TuiDriver } from './tui-driver'

const root = path.join(os.tmpdir(), `act-codex-e2e-${process.pid}`)
const zh = (i: TimelineItem): string => (i.translation.segments ?? []).map((s) => s.v).join('')

describe.runIf(process.env.ACT_REAL_CLI === '1')('real Codex session observed through the shared App Server', () => {
  let tui: TuiDriver | undefined
  let closeClient: (() => void) | undefined
  afterAll(async () => {
    tui?.kill()
    closeClient?.()
    // Best effort: the shared daemon keeps the finished thread loaded and may hold its cwd open
    // (observed with Codex 0.166). Leftover temp dirs are harmless.
    await fs.rm(root, { recursive: true, force: true }).catch(() => {})
  })

  it('shows a live Chinese timeline, the approval wait, and the user decline', { timeout: 300_000 }, async () => {
    const cli = await resolveCodex()
    expect(cli).not.toBeNull()
    const project = path.join(root, '测试 项目')
    const outside = path.join(root, 'outside', 'approval-test.txt')
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(path.join(project, 'validate.js'), 'export function isEmail(s) {\n  return s.includes("@")\n}\n')

    await ensureDaemon(cli!.path)
    const client = await connectAppServer(cli!.path, 'e2e')
    closeClient = client.close
    const updates: Array<{ at: number; items: TimelineItem[] }> = []
    const t0 = Date.now()
    const observer = new CodexObserver(client, {
      sessionId: 'e2e',
      projectDir: project,
      launchedAtSec: Math.floor(Date.now() / 1000) - 2,
      takenThreadIds: () => new Set(),
      hasSiblingSession: () => false,
      onUpdate: (items) => updates.push({ at: Date.now() - t0, items })
    })
    observer.start()

    tui = startTui(cli!.path, [...CODEX_TUI_ARGS, '-c', 'sandbox_mode="workspace-write"', '-c', 'model_reasoning_effort="low"'], project)
    for (let i = 0; i < 20 && !/Ask Codex to do anything/.test(tui.visible()); i++) {
      if (/Hooks need review/.test(tui.visible())) tui.write('\x1b') // skip: does not change hook trust
      await sleep(1000)
    }
    expect(tui.visible()).toMatch(/Ask Codex to do anything/)
    await sleep(1500) // let the composer finish initialising before typing

    expect(await submit(tui, `Read validate.js and run the command node --version. Then write the word ok into the file ${outside} . Always reply in English, in one short sentence.`)).toBe(true)

    // Wait for the approval to show up in OUR timeline, then decline in the TUI like a user would.
    const waitUntil = async (pred: () => boolean, ms: number): Promise<boolean> => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (pred()) return true
      return false
    }
    const snapshot = (): TimelineItem[] => observer.mapper.snapshot()
    const sawApproval = await waitUntil(() => snapshot().some((i) => i.event.executionState === 'waiting-user'), 150_000)
    const approvalAt = Date.now() - t0
    const tuiAtApproval = tui.visible()
    if (sawApproval) tui.write('\x1b')
    await waitUntil(() => snapshot().some((i) => i.event.kind === 'turn' && i.event.finalized), 60_000)

    const items = snapshot()
    console.log(JSON.stringify({
      cli: cli!.version,
      link: observer.link,
      threadId: observer.threadId,
      lastJoinError: observer.lastJoinError,
      tuiAtEnd: tui.visible().split(/\r?\n/).filter((l) => l.trim()).slice(-25),
      approvalAtMs: approvalAt,
      updates: updates.filter((u) => u.items.length).map((u) => `${u.at}ms ×${u.items.length}`),
      timeline: items.map((i) => `[${i.event.kind}/${i.event.executionState}] ${zh(i) || i.event.originalText.slice(0, 100)}`)
    }, null, 2))

    expect(observer.link).toBe('connected')
    // The TUI itself still showed its own approval prompt with its own options: the observer did not answer.
    expect(sawApproval).toBe(true)
    expect(tuiAtApproval).toMatch(/Would you like to run the following command\?/)
    // Continuous: tool cards before the turn ended.
    const tools = items.filter((i) => i.event.toolName === 'commandExecution')
    expect(tools.length).toBeGreaterThanOrEqual(2)
    // Declined write never shown as done, and really not executed (I4).
    const write = tools.find((i) => i.event.technical?.command?.includes('approval-test.txt'))
    expect(write?.event.executionState).toBe('cancelled')
    await expect(fs.access(outside)).rejects.toThrow()
    // Paths with Chinese and spaces were matched for binding and kept verbatim (I3).
    expect(items.some((i) => (i.event.technical?.cwd ?? '').includes('测试 项目') || zh(i).includes('测试 项目'))).toBe(true)

    // Translation pipeline on the real Codex messages, with a local fake service (no network).
    const sent: string[] = []
    const coordinator = new TranslationCoordinator(() => {})
    coordinator.configure(new Translator(async (tpl) => { sent.push(tpl); return `【译】${tpl}` }, 'e2e'))
    const messages = items.filter((i) => i.event.kind === 'message' || i.event.kind === 'final')
    coordinator.decorate(messages)
    await sleep(200)
    const decorated = coordinator.decorate(messages)
    console.log(JSON.stringify({ sentToService: sent, translations: decorated.map((i) => [i.translation.status, i.translation.segments?.[0]?.v ?? i.translation.reason]) }, null, 2))
    expect(decorated.length).toBeGreaterThan(0)
    for (const d of decorated) expect(['success', 'not-needed']).toContain(d.translation.status)
    // Technical content never reaches the service; it is restored locally byte-identical.
    for (const tpl of sent) expect(tpl).not.toMatch(/validate\.js|approval-test\.txt|[A-Za-z]:\\/)
    for (const d of decorated.filter((x) => x.translation.status === 'success')) expect(d.translation.segments![0].v).toBe(`【译】${d.event.originalText}`)
  })
})
