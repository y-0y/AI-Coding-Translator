// Starts the user's real Claude Code CLI in their own terminal with per-session http hooks
// injected via `--settings`. The user's own Claude/Shell configuration is never modified (I6).
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'

const run = promisify(execFile)

/** Hook events forwarded to the app. SessionStart is omitted: it does not support http hooks (SPIKE_REPORT §1). */
export const FORWARDED_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PermissionDenied',
  'PostToolUse',
  'PostToolUseFailure',
  'MessageDisplay',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'SessionEnd'
] as const

const HOOK_TIMEOUT_SECONDS = 3

export function buildHookSettings(hookUrl: string): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, unknown[]> = {}
  for (const e of FORWARDED_EVENTS) {
    hooks[e] = [{ hooks: [{ type: 'http', url: hookUrl, timeout: HOOK_TIMEOUT_SECONDS }] }]
  }
  return { hooks }
}

/** cmd.exe expands %VAR% even inside quotes in batch files. Windows paths cannot contain `"`. */
const batchQuote = (s: string): string => `"${s.replace(/%/g, '%%')}"`

export function buildLaunchScript(projectDir: string, cliPath: string, settingsPath: string): string {
  return [
    '@echo off',
    'chcp 65001 >nul',
    `cd /d ${batchQuote(projectDir)}`,
    `call ${batchQuote(cliPath)} --settings ${batchQuote(settingsPath)}`,
    ''
  ].join('\r\n')
}

/** Windows Terminal treats `;` as a command separator in its own arguments. */
export const escapeForWt = (arg: string): string => arg.replace(/;/g, '\\;')

export const launchCommandFor = (scriptPath: string): string => `cmd /k "${scriptPath}"`

export async function resolveClaude(): Promise<{ path: string; version: string } | null> {
  let candidates: string[]
  try {
    const { stdout } = await run('where.exe', ['claude'], { windowsHide: true })
    candidates = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  } catch {
    return null
  }
  const rank = (p: string): number => ['.exe', '.cmd', '.bat'].indexOf(path.extname(p).toLowerCase())
  const cli = candidates.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b))[0]
  if (!cli) return null
  const { stdout } = await run('cmd.exe', ['/d', '/s', '/c', `""${cli}" --version"`], {
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 15000
  })
  return { path: cli, version: stdout.trim().split(/\r?\n/)[0] }
}

export async function hasWindowsTerminal(): Promise<boolean> {
  try {
    await run('where.exe', ['wt.exe'], { windowsHide: true })
    return true
  } catch {
    return false
  }
}

export interface PreparedLaunch {
  scriptPath: string
  settingsPath: string
  command: string
}

export async function prepareLaunch(sessionDir: string, projectDir: string, cliPath: string, hookUrl: string): Promise<PreparedLaunch> {
  await fs.mkdir(sessionDir, { recursive: true })
  const settingsPath = path.join(sessionDir, 'hooks.settings.json')
  const scriptPath = path.join(sessionDir, 'launch-claude.cmd')
  await fs.writeFile(settingsPath, JSON.stringify(buildHookSettings(hookUrl), null, 2), 'utf8')
  await fs.writeFile(scriptPath, buildLaunchScript(projectDir, cliPath, settingsPath), 'utf8')
  return { scriptPath, settingsPath, command: launchCommandFor(scriptPath) }
}

export function openInTerminal(scriptPath: string, useWindowsTerminal: boolean): void {
  const child = useWindowsTerminal
    ? spawn('wt.exe', ['-w', 'new', 'new-tab', '--title', 'Claude Code (ACT)', 'cmd.exe', '/k', escapeForWt(scriptPath)], {
        detached: true,
        stdio: 'ignore'
      })
    : spawn('cmd.exe', ['/d', '/c', 'start', '"Claude Code (ACT)"', 'cmd.exe', '/k', `"${scriptPath}"`], {
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: true
      })
  child.unref()
}
