import { describe, expect, it } from 'vitest'
import { buildLaunchScript, escapeForWt, launchCommandFor } from '../../src/main/terminal/external-terminal'
import { CODEX_TUI_ARGS } from '../../src/main/sources/codex/codex-launcher'

describe('external terminal launch script', () => {
  it('quotes every token and escapes % for cmd batch files', () => {
    const script = buildLaunchScript('C:\\项目 a\\100%done', 'C:\\npm\\codex.cmd', [...CODEX_TUI_ARGS])
    expect(script).toContain('chcp 65001 >nul')
    expect(script).toContain('cd /d "C:\\项目 a\\100%%done"')
    expect(script).toContain('call "C:\\npm\\codex.cmd" "--remote" "unix://"')
  })

  it('adds no permission, sandbox, approval or model overrides (I6)', () => {
    expect([...CODEX_TUI_ARGS]).toEqual(['--remote', 'unix://'])
    const script = buildLaunchScript('C:\\p', 'C:\\codex.exe', [...CODEX_TUI_ARGS])
    expect(script).not.toMatch(/sandbox|approval|dangerously|bypass|--yolo|-c |--config|model/i)
  })

  it('escapes Windows Terminal separators', () => {
    expect(escapeForWt('C:\\a;b\\x.cmd')).toBe('C:\\a\\;b\\x.cmd')
  })

  it('provides a command usable from both cmd and PowerShell', () => {
    expect(launchCommandFor('C:\\x y\\launch-codex.cmd')).toBe('cmd /k "C:\\x y\\launch-codex.cmd"')
  })
})
