// Starts a CLI in the user's own terminal (Windows Terminal, fallback cmd) through a generated batch file.
// Program and arguments are written separately and quoted; task text is never part of the command line.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** cmd.exe expands %VAR% even inside quotes in batch files. Windows paths cannot contain `"`. */
export const batchQuote = (s: string): string => `"${s.replace(/%/g, '%%')}"`

/** Args must be fixed launcher flags, never user task text. */
export function buildLaunchScript(projectDir: string, cliPath: string, args: string[]): string {
  return [
    '@echo off',
    'chcp 65001 >nul',
    `cd /d ${batchQuote(projectDir)}`,
    `call ${[cliPath, ...args].map(batchQuote).join(' ')}`,
    ''
  ].join('\r\n')
}

/** Windows Terminal treats `;` as a command separator in its own arguments. */
export const escapeForWt = (arg: string): string => arg.replace(/;/g, '\\;')

export const launchCommandFor = (scriptPath: string): string => `cmd /k "${scriptPath}"`

export async function writeLaunchScript(sessionDir: string, name: string, content: string): Promise<string> {
  await fs.mkdir(sessionDir, { recursive: true })
  const scriptPath = path.join(sessionDir, name)
  await fs.writeFile(scriptPath, content, 'utf8')
  return scriptPath
}

/** Resolves a CLI on PATH, preferring a native .exe over npm .cmd shims. */
export async function resolveCli(name: string): Promise<string | null> {
  let candidates: string[]
  try {
    const { stdout } = await run('where.exe', [name], { windowsHide: true })
    candidates = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  } catch {
    return null
  }
  const rank = (p: string): number => ['.exe', '.cmd', '.bat'].indexOf(path.extname(p).toLowerCase())
  return candidates.filter((p) => rank(p) >= 0).sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/** Runs a resolved CLI (.exe directly, .cmd through cmd.exe) and returns stdout. */
export async function runCli(cliPath: string, args: string[], timeoutMs = 15000): Promise<string> {
  if (path.extname(cliPath).toLowerCase() === '.exe') {
    const { stdout } = await run(cliPath, args, { windowsHide: true, timeout: timeoutMs })
    return stdout
  }
  const line = [cliPath, ...args].map((a) => `"${a}"`).join(' ')
  const { stdout } = await run('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: timeoutMs
  })
  return stdout
}

export async function hasWindowsTerminal(): Promise<boolean> {
  return (await resolveCli('wt')) !== null
}

export function openInTerminal(scriptPath: string, title: string, useWindowsTerminal: boolean): void {
  const child = useWindowsTerminal
    ? spawn('wt.exe', ['-w', 'new', 'new-tab', '--title', title, 'cmd.exe', '/k', escapeForWt(scriptPath)], {
        detached: true,
        stdio: 'ignore'
      })
    : spawn('cmd.exe', ['/d', '/c', 'start', `"${title}"`, 'cmd.exe', '/k', `"${scriptPath}"`], {
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: true
      })
  child.unref()
}
