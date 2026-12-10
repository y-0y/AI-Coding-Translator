// Scenario: real Codex TUI + read-only observer on the shared daemon.
// 1) TUI starts  2) observer rejoins the TUI's thread  3) task typed into TUI
// 4) approval request appears -> observer does NOT answer -> user denies in TUI (Esc)
const fs = require('fs')
const path = require('path')
const { startTui, sleep } = require('./tui')
const { startObserver } = require('./observer')

const LOG = path.join(__dirname, 'observer-log-approved.jsonl')
fs.writeFileSync(LOG, '')
const t0 = Date.now()
const log = (rec) => fs.appendFileSync(LOG, JSON.stringify({ t: Date.now() - t0, ...rec }) + '\n')
const proj = path.join(__dirname, 'proj')
const outside = path.join(__dirname, 'outside', 'approval-test.txt')

;(async () => {
  setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2) }, 200000).unref()
  const tui = startTui(proj, ['--remote', 'unix://', '-c', 'model_reasoning_effort="low"', '-c', 'sandbox_mode="workspace-write"'])
  const launchedAtSec = Math.floor(Date.now() / 1000) - 2
  for (let i = 0; i < 6; i++) {
    await sleep(3000)
    if (/Hooks need review/.test(tui.visible())) tui.write('\x1b')
    else if (/Ask Codex to do anything/.test(tui.visible())) break
  }
  console.log('TUI ready:', /Ask Codex/.test(tui.visible()))

  let approvalSeen = null
  const obs = startObserver((m) => {
    log(m)
    if (m.kind === 'server-request') approvalSeen = m.msg
  })
  const init = await obs.request('initialize', { clientInfo: { name: 'act-spike', title: null, version: '0.0.1' }, capabilities: { experimentalApi: false, requestAttestation: false } })
  log({ kind: 'init-response', msg: init })
  obs.notify('initialized', {})
  const loaded = await obs.request('thread/loaded/list', {})
  log({ kind: 'loaded', msg: loaded })
  console.log('loaded threads:', JSON.stringify(loaded.result ?? loaded.error))

  // Pick the loaded thread whose cwd is our project.
  let threadId = null
  for (const id of loaded.result?.data ?? []) {
    const r = await obs.request('thread/read', { threadId: id })
    log({ kind: 'thread-read', msg: r })
    if (r.result?.thread?.cwd === proj && Number(r.result.thread.createdAt) >= launchedAtSec) threadId = id
  }
  console.log('matched thread (before first prompt):', threadId)

  tui.write(`Edit validate.js so isEmail also requires a dot after the @ sign. Then write the word ok into the file ${outside} . Reply in one short sentence.`)
  await sleep(500)
  tui.write('\r')

  // The thread may only be created once the first prompt is submitted.
  for (let i = 0; i < 20 && !threadId; i++) {
    await sleep(500)
    const again = await obs.request('thread/loaded/list', {})
    for (const id of again.result?.data ?? []) {
      const r = await obs.request('thread/read', { threadId: id })
      if (r.result?.thread?.cwd === proj && Number(r.result.thread.createdAt) >= launchedAtSec) threadId = id
    }
  }
  console.log('matched thread:', threadId)
  // The rollout only exists after the first prompt is persisted: retry the rejoin.
  let resumed
  for (let i = 0; i < 40; i++) {
    resumed = await obs.request('thread/resume', { threadId, excludeTurns: true })
    if (!resumed.error) break
    await sleep(250)
  }
  log({ kind: 'resume-response', msg: resumed })
  console.log('resume:', resumed.error ? JSON.stringify(resumed.error) : `ok at +${Date.now() - t0}ms`)

  const end = Date.now() + 120000
  let denied = false
  while (Date.now() < end) {
    await sleep(1000)
    if (approvalSeen && !denied) {
      console.log('OBSERVER GOT SERVER REQUEST:', approvalSeen.method)
      await sleep(1500)
      console.log('===== TUI AT APPROVAL =====\n' + tui.visible())
      tui.write('y') // user approves in the TUI
      denied = true
      log({ kind: 'action', text: 'pressed Esc in TUI to deny' })
    }
    if (/Ask Codex to do anything|›\s*$/.test(tui.visible()) && denied) {
      const lines = fs.readFileSync(LOG, 'utf8')
      if (lines.includes('turn/completed')) break
    }
  }
  await sleep(2000)
  console.log('===== TUI FINAL =====\n' + tui.visible())
  console.log('outside file created?', fs.existsSync(outside))
  obs.close()
  tui.kill()
  process.exit(0)
})()
