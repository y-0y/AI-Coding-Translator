import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildHookSettings, FORWARDED_EVENTS, prepareClaudeLaunch } from '../../src/main/sources/claude/claude-launcher'

const root = path.join(os.tmpdir(), `act-claude-launch-${process.pid}`)

describe('claude launcher', () => {
  afterAll(() => fs.rm(root, { recursive: true, force: true }))

  it('builds http-only hooks with a short timeout and no decision-capable handlers', () => {
    const s = buildHookSettings('http://127.0.0.1:1234/h/tok')
    expect(Object.keys(s.hooks)).toEqual([...FORWARDED_EVENTS])
    expect(Object.keys(s.hooks)).not.toContain('SessionStart') // not supported for http hooks
    for (const groups of Object.values(s.hooks)) {
      const handler = (groups[0] as { hooks: Array<Record<string, unknown>> }).hooks[0]
      expect(handler).toEqual({ type: 'http', url: 'http://127.0.0.1:1234/h/tok', timeout: 3 })
    }
    // I6: only hooks are injected; no permission, sandbox or model settings.
    expect(Object.keys(s)).toEqual(['hooks'])
  })

  it('writes the per-session settings file and a launch script that only adds --settings', async () => {
    const p = await prepareClaudeLaunch(path.join(root, 's1'), 'C:\\项目 a\\100%x', 'C:\\npm\\claude.cmd', 'http://127.0.0.1:9/h/token_abcdefghijklmnop')
    const settings = JSON.parse(await fs.readFile(p.settingsPath, 'utf8'))
    expect(settings.hooks.PreToolUse[0].hooks[0].url).toBe('http://127.0.0.1:9/h/token_abcdefghijklmnop')
    const script = await fs.readFile(p.scriptPath, 'utf8')
    expect(script).toContain('cd /d "C:\\项目 a\\100%%x"')
    expect(script).toContain(`call "C:\\npm\\claude.cmd" "--settings" "${p.settingsPath}"`)
    expect(script).not.toMatch(/dangerously|bypass|--permission-mode|--model|--allowedTools/i)
    expect(p.command).toBe(`cmd /k "${p.scriptPath}"`)
  })
})
