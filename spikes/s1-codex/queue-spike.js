// S2 spike: does `codex queue` deliver a message into a running TUI session (idle and busy)?
// Uses a throwaway session in a temp dir. Message text is passed as an argv element (no shell).
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { startTui, sleep } = require('./tui')
const { startObserver } = require('./observer')

const CODEX_JS = path.join(process.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
const ENTER = String.fromCharCode(13)
const proj = path.join(os.tmpdir(), `act-queue-spike-${process.pid}`)
fs.mkdirSync(proj, { recursive: true })
const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const tail = (tui, n) => tui.visible().split(/\r?\n/).filter((l) => l.trim()).slice(-n).join('\n')

/** Type a prompt and make sure the TUI accepted it (Enter can be swallowed while a notice renders). */
async function submit(tui, text) {
  tui.write(text)
  await sleep(600)
  for (let i = 0; i < 6; i++) {
    tui.write(ENTER)
    await sleep(2500)
    const lastPrompt = tui.visible().split(/\r?\n/).reverse().find((l) => l.startsWith('›')) || ''
    if (!lastPrompt.includes(text.slice(0, 30))) return true
  }
  return false
}

function queue(threadId, message, extra = []) {
  return new Promise((resolve) => {
    const args = [CODEX_JS, 'queue', '--thread', threadId, '--remote', 'unix://', ...extra, '--message', message]
    const p = spawn(process.execPath, args, { windowsHide: true })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => resolve({ code, out: out.trim() }))
  })
}

;(async () => {
  setTimeout(() => { log('HARD TIMEOUT'); process.exit(2) }, 300000).unref()
  const tui = startTui(proj, ['--remote', 'unix://', '-c', 'model_reasoning_effort="low"'])
  for (let i = 0; i < 25 && !/Ask Codex to do anything/.test(tui.visible()); i++) {
    if (/Hooks need review/.test(tui.visible())) tui.write('\x1b')
    await sleep(1000)
  }
  await sleep(2000)
  log('first submitted:', await submit(tui, 'Do not use any tools. Reply with exactly: FIRST-OK'))

  const userMessages = []
  const obs = startObserver((m) => {
    const msg = m.msg || {}
    const p = msg.params || {}
    if (msg.method === 'item/completed' && p.item?.type === 'userMessage') {
      const text = (p.item.content || []).map((c) => c.text).join('')
      userMessages.push(text)
      log('userMessage:', JSON.stringify(text))
    }
    if (msg.method === 'turn/started' || msg.method === 'turn/completed') log(msg.method, p.turn?.status ?? '')
    if (msg.method === 'thread/queue/changed') log('queue/changed', JSON.stringify(p).slice(0, 240))
  })
  await obs.request('initialize', { clientInfo: { name: 'act-queue-spike', title: null, version: '0' }, capabilities: { experimentalApi: false, requestAttestation: false } })
  await obs.notify('initialized', {})

  let threadId
  for (let i = 0; i < 60 && !threadId; i++) {
    await sleep(1000)
    const l = await obs.request('thread/loaded/list', {})
    for (const id of l.result?.data ?? []) {
      const r = await obs.request('thread/read', { threadId: id })
      const t = r.result?.thread
      if (t && t.cwd?.toLowerCase() === proj.toLowerCase() && !t.ephemeral && t.preview) threadId = id
    }
  }
  log('thread', threadId)
  if (!threadId) {
    log(tail(tui, 10))
    process.exit(1)
  }
  for (let i = 0; i < 20; i++) {
    const r = await obs.request('thread/resume', { threadId, excludeTurns: true })
    if (!r.error) break
    await sleep(500)
  }
  for (let i = 0; i < 60 && !/Worked for/.test(tui.visible()); i++) await sleep(1000)
  await sleep(1500)
  log('--- TUI idle before queue ---\n' + tail(tui, 6))

  // 1) Idle: exact text incl. characters that cmd.exe would mangle.
  const msgIdle = 'Do not use any tools. Reply with exactly: QUEUE-IDLE-OK (quote test: "a" 100% & ^ caret)'
  log('queue idle ->', JSON.stringify(await queue(threadId, msgIdle)))
  for (let i = 0; i < 40 && !userMessages.some((u) => u.includes('QUEUE-IDLE')); i++) await sleep(1000)
  const idleDelivered = userMessages.some((u) => u.includes('QUEUE-IDLE'))
  log('idle delivered:', idleDelivered, '| exact text:', userMessages.includes(msgIdle))
  if (!idleDelivered) {
    log('retry with --resume ->', JSON.stringify(await queue(threadId, 'Do not use any tools. Reply with exactly: QUEUE-RESUME-OK', ['--resume'])))
    for (let i = 0; i < 40 && !userMessages.some((u) => u.includes('QUEUE-RESUME')); i++) await sleep(1000)
    log('resume delivered:', userMessages.some((u) => u.includes('QUEUE-RESUME')))
  }
  await sleep(8000)
  log('--- TUI after idle queue ---\n' + tail(tui, 10))

  // 2) Busy
  log('busy task submitted:', await submit(tui, 'Run the shell command: ping -n 10 127.0.0.1 . Then reply with exactly: PING-DONE'))
  await sleep(3000)
  log('queue busy ->', JSON.stringify(await queue(threadId, 'Do not use any tools. Reply with exactly: QUEUE-BUSY-OK')))
  await sleep(1500)
  log('--- TUI while busy ---\n' + tail(tui, 10))
  for (let i = 0; i < 90 && !userMessages.some((u) => u.includes('QUEUE-BUSY')); i++) await sleep(1000)
  await sleep(8000)
  log('busy delivered:', userMessages.some((u) => u.includes('QUEUE-BUSY')))
  log('userMessages order:', JSON.stringify(userMessages.map((u) => u.slice(0, 50))))
  log('--- TUI final ---\n' + tail(tui, 14))
  obs.close()
  tui.kill()
  await sleep(500)
  process.exit(0)
})()
