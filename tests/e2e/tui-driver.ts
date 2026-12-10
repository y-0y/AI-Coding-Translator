// Test-only driver: runs the real Codex TUI in a pseudo-terminal and renders its screen headlessly.
import { Terminal } from '@xterm/headless'
import * as pty from 'node-pty'

export interface TuiDriver {
  visible(): string
  write(s: string): void
  kill(): void
}

export function startTui(cliPath: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): TuiDriver {
  const cols = 120
  const rows = 40
  const term = new Terminal({ cols, rows, allowProposedApi: true })
  // node-pty quotes array arguments itself (same form as the S0 spike).
  const p = pty.spawn('cmd.exe', ['/d', '/c', cliPath, ...args], { name: 'xterm-256color', cols, rows, cwd, env: env as Record<string, string> })
  p.onData((d) => term.write(d))
  return {
    visible: () => {
      const b = term.buffer.active
      const lines: string[] = []
      for (let i = b.viewportY; i < b.viewportY + rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '')
      return lines.join('\n')
    },
    write: (s) => p.write(s),
    kill: () => p.kill()
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const HOOKS_DIALOG = /Hooks need review/

/**
 * Codex shows "Hooks need review" when the user's config has new hooks (e.g. installed by another tool),
 * sometimes seconds after its input box appeared. Esc skips it without changing hook trust.
 * Waits until the dialog has stayed away for `calmSeconds`.
 */
export async function dismissCodexHooks(tui: TuiDriver, calmSeconds = 2): Promise<void> {
  for (let i = 0, calm = 0; i < 40 && calm < calmSeconds; i++) {
    if (HOOKS_DIALOG.test(tui.visible())) {
      tui.write('\x1b')
      calm = 0
    } else calm++
    await sleep(1000)
  }
}

/** Type a prompt and make sure the TUI accepted it (Enter can be swallowed while a notice renders). */
export async function submit(tui: TuiDriver, text: string): Promise<boolean> {
  await dismissCodexHooks(tui)
  tui.write(text)
  await sleep(600)
  for (let i = 0; i < 6; i++) {
    if (HOOKS_DIALOG.test(tui.visible())) {
      // The dialog appeared while typing: the text went into it. Skip it and type again.
      await dismissCodexHooks(tui)
      tui.write(text)
      await sleep(600)
    }
    tui.write(String.fromCharCode(13))
    await sleep(2500)
    // The prompt line of the input box (menu items of a dialog, "› 1. …", are not it).
    const lastPrompt = tui.visible().split(/\r?\n/).reverse().find((l) => l.startsWith('›') && !/^›\s*\d+\./.test(l)) ?? ''
    if (!HOOKS_DIALOG.test(tui.visible()) && !lastPrompt.includes(text.slice(0, 30))) return true
  }
  return false
}
