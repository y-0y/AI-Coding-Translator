// Step 2: walk through TUI startup screens, printing each, to find the input prompt.
const { startTui, sleep } = require('./tui')

;(async () => {
  const tui = startTui(__dirname + '\\proj')
  for (let step = 0; step < 6; step++) {
    await sleep(5000)
    const v = tui.visible()
    console.log(`===== STEP ${step} =====\n${v}\n`)
    if (/Hooks need review/.test(v)) tui.write('\x1b') // esc = skip, does not change trust
    else break
  }
  tui.kill()
  process.exit(0)
})()
