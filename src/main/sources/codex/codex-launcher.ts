// Launches the user's real Codex TUI attached to the shared App Server daemon.
// Only `--remote unix://` is added; model, sandbox and approval settings stay the user's own (I6).
import path from 'node:path'
import { buildLaunchScript, launchCommandFor, resolveCli, runCli, writeLaunchScript } from '../../terminal/external-terminal'

/** `unix://` = the default shared daemon socket (`codex --help`, 0.166.0). */
export const CODEX_TUI_ARGS = ['--remote', 'unix://'] as const

export async function resolveCodex(): Promise<{ path: string; version: string } | null> {
  const cli = await resolveCli('codex')
  if (!cli) return null
  const out = await runCli(cli, ['--version'])
  return { path: cli, version: out.trim().split(/\r?\n/)[0] }
}

export async function prepareCodexLaunch(sessionDir: string, projectDir: string, codexPath: string): Promise<{ scriptPath: string; command: string }> {
  const scriptPath = await writeLaunchScript(sessionDir, 'launch-codex.cmd', buildLaunchScript(projectDir, codexPath, [...CODEX_TUI_ARGS]))
  return { scriptPath, command: launchCommandFor(scriptPath) }
}

export const sessionDirFor = (baseDir: string, sessionId: string): string => path.join(baseDir, sessionId)
