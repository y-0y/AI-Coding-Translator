// Sends a user message into a running Codex session with Codex's own command:
//   codex queue --thread <id> --remote unix:// --message=<text>
// Verified (SPIKE_REPORT S2): idle -> starts a turn immediately; busy -> runs after the current turn;
// the text arrives byte-identical. No shell is involved: cmd.exe would reinterpret " % & ^.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export interface CodexRunner {
  command: string
  prefixArgs: string[]
  env?: NodeJS.ProcessEnv
}

/**
 * How to run Codex without a shell: a native .exe directly, or the npm launcher script (codex.js)
 * with Node. Under Electron, process.execPath is Electron itself, run in Node mode.
 */
export function codexRunnerFor(codexPath: string, nodeExecPath: string = process.execPath): CodexRunner | null {
  const ext = path.extname(codexPath).toLowerCase()
  if (ext === '.exe') return { command: codexPath, prefixArgs: [] }
  const script = path.join(path.dirname(codexPath), 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  if (!fs.existsSync(script)) return null
  return { command: nodeExecPath, prefixArgs: [script], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
}

export const THREAD_ID = /^[0-9a-f-]{8,64}$/i
export const MAX_MESSAGE_CHARS = 20000

export type QueueResult = { ok: true; queuedId?: string } | { ok: false; error: string }

/** `--message=<text>` (one argv element) so text starting with "-" is never parsed as a flag. */
export function queueArgs(threadId: string, message: string): string[] {
  return ['queue', '--thread', threadId, '--remote', 'unix://', `--message=${message}`]
}

export function queueMessage(runner: CodexRunner, threadId: string, message: string): Promise<QueueResult> {
  if (!THREAD_ID.test(threadId)) return Promise.resolve({ ok: false, error: '会话 ID 无效' })
  if (!message.trim() || message.length > MAX_MESSAGE_CHARS || message.includes('\u0000')) {
    return Promise.resolve({ ok: false, error: '消息为空、过长或包含无效字符' })
  }
  return new Promise((resolve) => {
    execFile(runner.command, [...runner.prefixArgs, ...queueArgs(threadId, message)], { windowsHide: true, timeout: 30000, env: runner.env }, (err, stdout, stderr) => {
      const out = `${stdout}${stderr}`.trim()
      if (err) {
        resolve({ ok: false, error: out.split(/\r?\n/).pop() || err.message })
        return
      }
      const queuedId = /Queued message (\S+) for thread/.exec(out)?.[1]
      resolve({ ok: true, queuedId })
    })
  })
}
