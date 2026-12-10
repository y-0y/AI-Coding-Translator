// Step 1: does the interactive Codex TUI run on the shared app-server daemon?
const { execFileSync } = require('child_process')
const { startTui, sleep } = require('./tui')

;(async () => {
  const tui = startTui(__dirname + '\\proj')
  await sleep(Number(process.argv[2] || 12000))
  console.log('===== VISIBLE SCREEN =====')
  console.log(tui.visible())
  console.log('===== DAEMON =====')
  try {
    console.log(execFileSync('cmd.exe', ['/d', '/c', 'codex app-server daemon version'], { encoding: 'utf8' }))
  } catch (e) {
    console.log('daemon not reachable:', String(e.stdout || e.message).slice(0, 200))
  }
  tui.kill()
  process.exit(0)
})()
