// Starts the user's real Claude Code CLI in their own terminal with per-session http hooks injected
// via `--settings` (SPIKE_REPORT S0). The user's own Claude/Shell configuration is never modified (I6).
import fs from 'node:fs/promises'
import path from 'node:path'
import { buildLaunchScript, launchCommandFor, resolveCli, runCli, writeLaunchScript } from '../../terminal/external-terminal'

/** Hook events forwarded to the app. SessionStart is omitted: it does not support http hooks (SPIKE_REPORT S0). */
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

/** Only `http` hooks: the app answers every request with an empty 204, so it never makes a decision (I1/I4). */
export function buildHookSettings(hookUrl: string): { hooks: Record<string, unknown[]> } {
  const hooks: Record<string, unknown[]> = {}
  for (const e of FORWARDED_EVENTS) {
    hooks[e] = [{ hooks: [{ type: 'http', url: hookUrl, timeout: HOOK_TIMEOUT_SECONDS }] }]
  }
  return { hooks }
}

export async function resolveClaude(): Promise<{ path: string; version: string } | null> {
  const cli = await resolveCli('claude')
  if (!cli) return null
  const out = await runCli(cli, ['--version'])
  return { path: cli, version: out.trim().split(/\r?\n/)[0] }
}

/** Writes the per-session settings (hook URL contains the session token) and the launch script. */
export async function prepareClaudeLaunch(sessionDir: string, projectDir: string, cliPath: string, hookUrl: string): Promise<{ scriptPath: string; settingsPath: string; command: string }> {
  await fs.mkdir(sessionDir, { recursive: true })
  const settingsPath = path.join(sessionDir, 'hooks.settings.json')
  await fs.writeFile(settingsPath, JSON.stringify(buildHookSettings(hookUrl), null, 2), 'utf8')
  const scriptPath = await writeLaunchScript(sessionDir, 'launch-claude.cmd', buildLaunchScript(projectDir, cliPath, ['--settings', settingsPath]))
  return { scriptPath, settingsPath, command: launchCommandFor(scriptPath) }
}
