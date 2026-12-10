import { describe, expect, it } from 'vitest'
import {
  buildHookSettings,
  buildLaunchScript,
  escapeForWt,
  FORWARDED_EVENTS,
  launchCommandFor
} from '../../src/main/sources/claude-launcher'

describe('claude launcher', () => {
  it('builds http-only hooks with a short timeout and no decision-capable handlers', () => {
    const s = buildHookSettings('http://127.0.0.1:1234/h/tok')
    expect(Object.keys(s.hooks)).toEqual([...FORWARDED_EVENTS])
    expect(Object.keys(s.hooks)).not.toContain('SessionStart')
    for (const groups of Object.values(s.hooks)) {
      const handler = (groups[0] as { hooks: Array<Record<string, unknown>> }).hooks[0]
      expect(handler).toEqual({ type: 'http', url: 'http://127.0.0.1:1234/h/tok', timeout: 3 })
    }
    // I6: only hooks are injected; no permission or sandbox settings.
    expect(Object.keys(s)).toEqual(['hooks'])
  })

  it('quotes paths and escapes % for cmd batch files', () => {
    const script = buildLaunchScript('C:\\项目 a\\100%done', 'C:\\npm\\claude.cmd', 'C:\\data\\s\\hooks.settings.json')
    expect(script).toContain('chcp 65001 >nul')
    expect(script).toContain('cd /d "C:\\项目 a\\100%%done"')
    expect(script).toContain('call "C:\\npm\\claude.cmd" --settings "C:\\data\\s\\hooks.settings.json"')
    expect(script).not.toMatch(/dangerously|bypass|--permission-mode/i)
  })

  it('escapes Windows Terminal separators', () => {
    expect(escapeForWt('C:\\a;b\\x.cmd')).toBe('C:\\a\\;b\\x.cmd')
  })

  it('provides a command usable from both cmd and PowerShell', () => {
    expect(launchCommandFor('C:\\x y\\launch-claude.cmd')).toBe('cmd /k "C:\\x y\\launch-claude.cmd"')
  })
})
