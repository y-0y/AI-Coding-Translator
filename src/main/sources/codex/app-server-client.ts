// Read-only client for the shared Codex App Server daemon (docs/SPIKE_REPORT.md, Codex section).
// Transport: JSON-RPC over WebSocket, tunnelled through the stdio of `codex app-server proxy`.
// Invariant I4: this client has NO way to answer server requests (approvals, user input, tool calls).
// It only sends the observer requests listed in OBSERVER_METHODS, plus RENAME_METHOD when the user renames a session.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { Duplex } from 'node:stream'
import WebSocket from 'ws'

// All read-only. account/rateLimits/read: the user's own usage quota, shown locally only.
export const OBSERVER_METHODS = ['initialize', 'thread/loaded/list', 'thread/read', 'thread/resume', 'thread/turns/list', 'account/rateLimits/read'] as const
export type ObserverMethod = (typeof OBSERVER_METHODS)[number]
/** The only protocol write: the session's name, set when the user renames it in the sidebar (never automatically). */
export const RENAME_METHOD = 'thread/name/set'
type ClientMethod = ObserverMethod | typeof RENAME_METHOD

/** Notifications that carry account or machine details we do not need. */
export const OPTED_OUT_NOTIFICATIONS = [
  'account/updated',
  'account/rateLimits/updated',
  'thread/tokenUsage/updated',
  'remoteControl/status/changed',
  'hook/started',
  'hook/completed',
  'configWarning'
]

export interface RpcResponse {
  id: number
  result?: unknown
  error?: { code?: number; message?: string }
}

/** A notification (no id) or a server request (has id) from the daemon. */
export interface IncomingMessage {
  method: string
  params?: unknown
  id?: number | string
}

export interface AppServerClient {
  request(method: ClientMethod, params: unknown): Promise<RpcResponse>
  onMessage(cb: (m: IncomingMessage) => void): void
  onClose(cb: () => void): void
  close(): void
}

const REQUEST_TIMEOUT_MS = 15000

function spawnProxy(codexPath: string): ChildProcess {
  const opts = { stdio: ['pipe', 'pipe', 'ignore'] as ['pipe', 'pipe', 'ignore'], windowsHide: true }
  if (path.extname(codexPath).toLowerCase() === '.exe') return spawn(codexPath, ['app-server', 'proxy'], opts)
  return spawn('cmd.exe', ['/d', '/s', '/c', `""${codexPath}" app-server proxy"`], { ...opts, windowsVerbatimArguments: true })
}

/** `rateLimits`: keep the account/rateLimits/updated notification (only the quota client needs it). */
export async function connectAppServer(codexPath: string, clientVersion: string, opts: { rateLimits?: boolean } = {}): Promise<AppServerClient> {
  const child = spawnProxy(codexPath)
  // Duplex.from accepts a { readable, writable } pair at runtime; @types/node does not declare that overload.
  const tunnel = Duplex.from({ readable: child.stdout!, writable: child.stdin! } as unknown as Iterable<Buffer>)
  const ws = new WebSocket('ws://localhost/', { createConnection: () => tunnel as never })

  const pending = new Map<number, (r: RpcResponse) => void>()
  const messageListeners: Array<(m: IncomingMessage) => void> = []
  const closeListeners: Array<() => void> = []
  let nextId = 1
  let closed = false

  const shutdown = (): void => {
    if (closed) return
    closed = true
    for (const [id, resolve] of pending) resolve({ id, error: { message: 'connection closed' } })
    pending.clear()
    ws.terminate()
    // Ends only the proxy process tree we started (by PID, never by name).
    if (child.pid) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
    closeListeners.forEach((cb) => cb())
  }

  ws.on('message', (data) => {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }
    if (typeof msg.method !== 'string') {
      const id = msg.id as number
      pending.get(id)?.(msg as unknown as RpcResponse)
      pending.delete(id)
      return
    }
    const m = msg as unknown as IncomingMessage
    messageListeners.forEach((cb) => cb(m))
  })
  ws.on('close', shutdown)
  ws.on('error', shutdown)
  child.on('exit', shutdown)

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })

  const request = (method: ClientMethod, params: unknown): Promise<RpcResponse> =>
    new Promise((resolve) => {
      if (closed) return resolve({ id: -1, error: { message: 'connection closed' } })
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve({ id, error: { message: 'timeout' } })
      }, REQUEST_TIMEOUT_MS)
      pending.set(id, (r) => {
        clearTimeout(timer)
        resolve(r)
      })
      ws.send(JSON.stringify({ id, method, params }))
    })

  const init = await request('initialize', {
    clientInfo: { name: 'ai-coding-translator', title: 'AI Coding Translator', version: clientVersion },
    capabilities: {
      experimentalApi: false,
      requestAttestation: false,
      optOutNotificationMethods: opts.rateLimits ? OPTED_OUT_NOTIFICATIONS.filter((m) => m !== 'account/rateLimits/updated') : OPTED_OUT_NOTIFICATIONS
    }
  })
  if (init.error) {
    shutdown()
    throw new Error(`App Server initialize failed: ${init.error.message}`)
  }
  ws.send(JSON.stringify({ method: 'initialized', params: {} }))

  return {
    request,
    onMessage: (cb) => void messageListeners.push(cb),
    onClose: (cb) => void closeListeners.push(cb),
    close: shutdown
  }
}

/** `codex app-server daemon start` is idempotent: starts the shared daemon only if it is not running. */
export function ensureDaemon(codexPath: string): Promise<void> {
  const args = ['app-server', 'daemon', 'start']
  return new Promise((resolve, reject) => {
    const cb = (err: Error | null): void => (err ? reject(err) : resolve())
    if (path.extname(codexPath).toLowerCase() === '.exe') execFile(codexPath, args, { windowsHide: true, timeout: 30000 }, cb)
    else
      execFile('cmd.exe', ['/d', '/s', '/c', `""${codexPath}" ${args.join(' ')}"`], { windowsHide: true, windowsVerbatimArguments: true, timeout: 30000 }, cb)
  })
}
