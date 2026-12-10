// S3 spike: what does the daemon broadcast when a TUI switches threads with /resume?
// Throwaway sessions only. Observer never calls thread/resume: it only listens and reads.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { startTui, sleep } = require('./tui')
const { startObserver } = require('./observer')

const ENTER = String.fromCharCode(13)
const proj = path.join(os.tmpdir(), `act-resume-spike-${process.pid}`)
fs.mkdirSync(proj, { recursive: true })
const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const tail = (tui, n) => tui.visible().split(/\r?\n/).filter((l) => l.trim()).slice(-n).join('\n')

async function ready(tui) {
  for (let i = 0; i < 25 && !/Ask Codex to do anything/.test(tui.visible()); i++) {
    if (/Hooks need review/.test(tui.visible())) tui.write('\x1b')
    await sleep(1000)
  }
  await sleep(2000)
}
async function submit(tui, text) {
  tui.write(text)
  await sleep(600)
  for (let i = 0; i < 6; i++) {
    tui.write(ENTER)
    await sleep(2500)
    const lastPrompt = tui.visible().split(/\r?\n/).reverse().find((l) => l.startsWith('›')) || ''
    if (!lastPrompt.includes(text.slice(0, 20))) return true
  }
  return false
}
const args = ['--remote', 'unix://', '-c', 'model_reasoning_effort="low"']

;(async () => {
  setTimeout(() => { log('HARD TIMEOUT'); process.exit(2) }, 300000).unref()
  const short = (id) => (id ? String(id).slice(-6) : id)
  const obs = startObserver((m) => {
    const msg = m.msg || {}
    const p = msg.params || {}
    const tid = p.threadId || p.thread?.id
    if (!msg.method || msg.method.startsWith('item/agentMessage/delta')) return
    const extra = msg.method === 'thread/status/changed' ? JSON.stringify(p.status) : msg.method === 'thread/started' ? `ephemeral=${p.thread?.ephemeral} cwd=${p.thread?.cwd === proj}` : ''
    log('NOTIFY', msg.method, 'thread', short(tid), extra)
  })
  await obs.request('initialize', { clientInfo: { name: 'act-resume-spike', title: null, version: '0' }, capabilities: { experimentalApi: false, requestAttestation: false } })
  await obs.notify('initialized', {})

  // Session A: a finished task, then the window closes (like the user's old window).
  log('=== TUI-1 creates session A ===')
  const tui1 = startTui(proj, args)
  await ready(tui1)
  log('A submitted', await submit(tui1, 'Do not use any tools. Reply with exactly: AAA-OK'))
  for (let i = 0; i < 40 && !/Worked for/.test(tui1.visible()); i++) await sleep(1000)
  tui1.kill()
  await sleep(3000)

  // Session B: the app launches a new window (empty thread).
  log('=== TUI-2 starts (new empty session B) ===')
  const tui2 = startTui(proj, args)
  await ready(tui2)
  const list = async () => {
    const l = await obs.request('thread/loaded/list', {})
    const out = []
    for (const id of l.result?.data ?? []) {
      const t = (await obs.request('thread/read', { threadId: id })).result?.thread
      if (t && t.cwd === proj) out.push({ id: short(id), ephemeral: t.ephemeral, preview: (t.preview || '').slice(0, 20), status: t.status?.type, updatedAt: t.updatedAt })
    }
    return out
  }
  log('loaded threads in proj:', JSON.stringify(await list()))

  // In TUI-2: /resume and pick the most recent session (A).
  log('=== TUI-2 runs /resume ===')
  tui2.write('/resume')
  await sleep(800)
  tui2.write(ENTER)
  await sleep(4000)
  log('--- picker ---\n' + tail(tui2, 14))
  tui2.write(ENTER)
  await sleep(5000)
  log('--- after pick ---\n' + tail(tui2, 8))
  log('loaded threads in proj:', JSON.stringify(await list()))

  log('=== TUI-2 sends a message in the resumed session ===')
  log('submitted', await submit(tui2, 'Do not use any tools. Reply with exactly: RESUMED-OK'))
  for (let i = 0; i < 40 && !/RESUMED-OK[\s\S]*Worked for/.test(tui2.visible()); i++) await sleep(1000)
  log('loaded threads in proj:', JSON.stringify(await list()))
  log('--- final ---\n' + tail(tui2, 8))
  obs.close()
  tui2.kill()
  await sleep(500)
  process.exit(0)
})()
