// Real Codex: the launched window runs /resume to an older conversation; the app must follow it.
// Opt-in: ACT_REAL_CLI=1 npx vitest run tests/e2e/codex-resume.e2e.test.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { connectAppServer, ensureDaemon } from '../../src/main/sources/codex/app-server-client'
import { CODEX_TUI_ARGS, resolveCodex } from '../../src/main/sources/codex/codex-launcher'
import { CodexObserver } from '../../src/main/sources/codex/codex-observer'
import { dismissCodexHooks, sleep, startTui, submit, type TuiDriver } from './tui-driver'

const root = path.join(os.tmpdir(), `act-codex-resume-${process.pid}`)
const ENTER = String.fromCharCode(13)

async function ready(tui: TuiDriver): Promise<void> {
  for (let i = 0; i < 25 && !/Ask Codex to do anything/.test(tui.visible()); i++) {
    if (/Hooks need review/.test(tui.visible())) tui.write('\x1b') // skip: does not change hook trust
    await sleep(1000)
  }
  await sleep(2000)
}

describe.runIf(process.env.ACT_REAL_CLI === '1')('follow /resume in the launched Codex window', () => {
  const tuis: TuiDriver[] = []
  let closeClient: (() => void) | undefined
  afterAll(async () => {
    tuis.forEach((t) => t.kill())
    closeClient?.()
    await fs.rm(root, { recursive: true, force: true }).catch(() => {})
  })

  it('switches from the empty launched session to the resumed one and shows its history and new messages', { timeout: 300_000 }, async () => {
    const cli = (await resolveCodex())!
    const project = path.join(root, '恢复 测试')
    await fs.mkdir(project, { recursive: true })
    await ensureDaemon(cli.path)
    const args = [...CODEX_TUI_ARGS, '-c', 'model_reasoning_effort="low"']

    // 1. An older conversation A (its window is closed afterwards, like the user's earlier window).
    const tui1 = startTui(cli.path, args, project)
    tuis.push(tui1)
    await ready(tui1)
    expect(await submit(tui1, 'Do not use any tools. Reply with exactly: OLD-A-OK')).toBe(true)
    for (let i = 0; i < 40 && !/Worked for/.test(tui1.visible()); i++) await sleep(1000)
    tui1.kill()
    await sleep(2000)

    // 2. The app launches a new window; the observer binds its (empty) conversation B.
    const client = await connectAppServer(cli.path, 'e2e')
    closeClient = client.close
    const observer = new CodexObserver(client, {
      sessionId: 'e2e', projectDir: project, launchedAtSec: Math.floor(Date.now() / 1000) - 2,
      takenThreadIds: () => new Set(), hasSiblingSession: () => false, onUpdate: () => {}
    })
    observer.start()
    const tui2 = startTui(cli.path, args, project)
    tuis.push(tui2)
    await ready(tui2)
    for (let i = 0; i < 20 && !observer.threadId; i++) await sleep(1000)
    const emptyB = observer.threadId
    expect(emptyB).toBeDefined()
    expect(observer.link).toBe('joining')

    // 3. /resume in the launched window, pick the most recent conversation (A).
    await dismissCodexHooks(tui2)
    tui2.write('/resume')
    await sleep(800)
    tui2.write(ENTER)
    await sleep(4000)
    expect(tui2.visible()).toMatch(/Resume a previous session/)
    tui2.write(ENTER)
    for (let i = 0; i < 30 && observer.threadId === emptyB; i++) await sleep(1000)
    expect(observer.threadId).not.toBe(emptyB)
    for (let i = 0; i < 30 && observer.link !== 'connected'; i++) await sleep(1000)
    expect(observer.link).toBe('connected')

    const texts = (): string[] => observer.mapper.snapshot().map((x) => `${x.event.kind}:${x.event.originalText}`)
    for (let i = 0; i < 20 && !texts().some((t) => t.includes('OLD-A-OK')); i++) await sleep(500)
    expect(texts().some((t) => t.startsWith('turn:') && t.includes('Reply with exactly: OLD-A-OK'))).toBe(true) // A's history

    // 4. A new message in the resumed conversation appears live.
    expect(await submit(tui2, 'Do not use any tools. Reply with exactly: AFTER-RESUME-OK')).toBe(true)
    for (let i = 0; i < 60 && !texts().some((t) => /^(final|message):.*AFTER-RESUME-OK/.test(t)); i++) await sleep(1000)
    console.log(JSON.stringify({ emptyB, followed: observer.threadId, generation: observer.mapper.generation, timeline: texts().map((t) => t.slice(0, 80)) }, null, 2))
    expect(texts().some((t) => t.startsWith('turn:') && t.includes('AFTER-RESUME-OK'))).toBe(true)
    expect(texts().some((t) => /^(final|message):.*AFTER-RESUME-OK/.test(t))).toBe(true)
    observer.stop()
  })
})
