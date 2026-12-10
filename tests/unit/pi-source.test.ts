import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SessionManager } from '../../src/main/sessions/session-manager'
import { TranslationCoordinator } from '../../src/main/translation/coordinator'
import type { SessionUpdate } from '../../src/shared/types'

let root = ''
let manager: SessionManager | undefined
afterEach(async () => {
  await manager?.dispose()
  if (root) await fs.rm(root, { recursive: true, force: true })
})

it('discovers Pi and follows only the saved branch and visible content', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'act-pi-'))
  const dir = path.join(root, '--project--')
  await fs.mkdir(dir)
  const file = path.join(dir, 'session.jsonl')
  const timestamp = new Date().toISOString()
  const id = 'pi.custom-session'
  const entry = (id: string, parentId: string | null, message: Record<string, unknown>) => ({ type: 'message', id, parentId, timestamp, message })
  const jsonl = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
  await fs.writeFile(file, jsonl(
    { type: 'session', version: 3, id, timestamp, cwd: 'C:/example' },
    entry('system', null, { role: 'system', content: 'private system content' }),
    entry('question', 'system', { role: 'user', content: [{ type: 'text', text: 'Check the fixture' }] }),
    entry('old', 'question', { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Abandoned branch' }] }),
    entry('call', 'question', { role: 'assistant', stopReason: 'toolUse', content: [
      { type: 'thinking', thinking: 'private reasoning' }, { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { secret: 'private arguments' } }
    ] }),
    entry('result', 'call', { role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', isError: false, content: [{ type: 'text', text: 'private result' }] }),
    entry('answer', 'result', { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Visible answer' }] })
  ))
  const updates: SessionUpdate[] = []
  manager = new SessionManager((update) => updates.push(update), new TranslationCoordinator(() => {}), { codexHome: dir, claudeHome: dir, piSessions: root })
  expect(await manager.listLogSessions()).toMatchObject([{ agent: 'pi', id, preview: 'Check the fixture', activity: 'idle' }])
  expect(await manager.attachLog('pi', id)).toMatchObject({ agent: 'pi', threadId: id })
  await expect.poll(() => updates.at(-1)?.session.link).toBe('connected')
  const history = manager.list()[0].items.map((item) => item.event)
  expect(history).toMatchObject([
    { kind: 'turn', originalText: 'Check the fixture', history: true },
    { kind: 'tool', toolName: 'read', executionState: 'completed', history: true },
    { kind: 'final', originalText: 'Visible answer', history: true }
  ])
  expect(JSON.stringify(history)).not.toMatch(/private|Abandoned/)

  await fs.appendFile(file, jsonl(entry('new', 'question', { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'New branch answer' }] })))
  await expect.poll(() => updates.at(-1)?.items[0]?.event.originalText).toBe('New branch answer')
  expect(updates.at(-1)?.items[0].event.history).toBe(false)
  expect(updates.at(-1)?.removedIds).toContain(history[2].id)
})

it('offers the turns before the window on demand', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'act-pi-earlier-'))
  const dir = path.join(root, '--project--')
  await fs.mkdir(dir)
  const file = path.join(dir, 'session.jsonl')
  const timestamp = new Date().toISOString()
  const id = 'pi.long-session'
  const rows: unknown[] = [{ type: 'session', version: 3, id, timestamp, cwd: 'C:/example' }]
  let parent: string | null = null
  for (let i = 0; i < 25; i++) {
    rows.push({ type: 'message', id: `q${i}`, parentId: parent, timestamp, message: { role: 'user', content: [{ type: 'text', text: `question ${i}` }] } })
    rows.push({ type: 'message', id: `a${i}`, parentId: `q${i}`, timestamp, message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: `answer ${i}` }] } })
    parent = `a${i}`
  }
  await fs.writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
  const updates: SessionUpdate[] = []
  manager = new SessionManager((update) => updates.push(update), new TranslationCoordinator(() => {}), { codexHome: dir, claudeHome: dir, piSessions: root })
  await manager.attachLog('pi', id)
  await expect.poll(() => updates.at(-1)?.session.link).toBe('connected')
  expect(updates.at(-1)?.session.earlierTurns).toBe(5)
  const questions = (): string[] => manager!.list()[0].items.filter((item) => item.event.kind === 'turn').map((item) => item.event.originalText)
  expect(questions()).toHaveLength(20)
  expect(questions()[0]).toBe('question 5')

  const sessionId = manager.list()[0].session.id
  expect(await manager.loadEarlier(sessionId)).toBe(0)
  expect(questions()).toHaveLength(25)
  expect(questions()[0]).toBe('question 0')
  expect(manager.list()[0].items.every((item) => item.event.history === true)).toBe(true)
  expect(await manager.loadEarlier('not-a-session')).toBe(-1)
})

it('shows the exact Pi Bash command and preserves its result state', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'act-pi-bash-'))
  const file = path.join(root, 'bash.jsonl')
  const id = 'pi.bash-session'
  const timestamp = new Date().toISOString()
  const command = "  printf '%s\\n' 'first'\nprintf '%s\\n' 'second'  "
  const entry = (id: string, parentId: string | null, message: Record<string, unknown>) => ({ type: 'message', id, parentId, timestamp, message })
  const jsonl = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
  await fs.writeFile(file, jsonl(
    { type: 'session', version: 3, id, timestamp, cwd: 'C:/example' },
    entry('question', null, { role: 'user', content: 'Run the example' }),
    entry('calls', 'question', { role: 'assistant', stopReason: 'toolUse', content: [
      { type: 'toolCall', id: 'bash-1', name: 'bash', arguments: { command, timeout: 10 } },
      { type: 'toolCall', id: 'bash-2', name: 'bash', arguments: { command: { text: 'private value' } } },
      { type: 'toolCall', id: 'edit-1', name: 'edit', arguments: { command: 'private argument' } }
    ] })
  ))
  manager = new SessionManager(() => {}, new TranslationCoordinator(() => {}), { codexHome: root, claudeHome: root, piSessions: root })
  await manager.attachLog('pi', id)
  const steps = () => manager!.list()[0]?.items.map(({ event }) => event).filter((event) => event.toolName) ?? []
  await expect.poll(() => steps()[0]).toMatchObject({
    kind: 'command', toolName: 'bash', originalText: 'bash', technical: { command }, executionState: 'running', finalized: false
  })
  expect(steps().map((step) => step.technical)).toEqual([{ command }, undefined, undefined])

  await fs.appendFile(file, jsonl(entry('result', 'calls', {
    role: 'toolResult', toolCallId: 'bash-1', toolName: 'bash', isError: true,
    content: [{ type: 'text', text: 'private result' }]
  })))
  await expect.poll(() => steps()[0]).toMatchObject({ technical: { command }, executionState: 'failed', finalized: true })
  expect(JSON.stringify(steps())).not.toMatch(/private|timeout/)
})
