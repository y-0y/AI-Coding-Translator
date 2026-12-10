// Read-only App Server observer: JSON-RPC over WebSocket, tunnelled through `codex app-server proxy` stdio.
// It NEVER answers server requests (approvals etc.).
const { spawn, execFileSync } = require('child_process')
const { Duplex } = require('stream')
const WebSocket = require('ws')

function startObserver(onMessage) {
  const child = spawn('cmd.exe', ['/d', '/c', 'codex', 'app-server', 'proxy'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  child.stderr.on('data', (d) => onMessage({ kind: 'stderr', text: String(d) }))
  const tunnel = Duplex.from({ readable: child.stdout, writable: child.stdin })
  const ws = new WebSocket('ws://localhost/', { createConnection: () => tunnel })
  const pending = new Map()
  let nextId = 1
  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  ws.on('message', (data) => {
    let msg
    try {
      msg = JSON.parse(String(data))
    } catch {
      onMessage({ kind: 'unparsed', text: String(data).slice(0, 500) })
      return
    }
    if (msg.id !== undefined && !msg.method && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
      return
    }
    onMessage({ kind: msg.id !== undefined ? 'server-request' : 'notification', msg })
  })
  const request = async (method, params) => {
    await opened
    return new Promise((resolve) => {
      const id = nextId++
      pending.set(id, resolve)
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  const notify = async (method, params) => {
    await opened
    ws.send(JSON.stringify({ method, params }))
  }
  const close = () => {
    try {
      ws.terminate()
    } catch {}
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {}
  }
  return { request, notify, close, opened }
}

module.exports = { startObserver }
