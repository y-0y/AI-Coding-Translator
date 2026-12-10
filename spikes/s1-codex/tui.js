// Spike helper: run the real Codex TUI in a pseudo-terminal and render its screen with @xterm/headless.
const pty = require('node-pty')
const { Terminal } = require('@xterm/headless')

const COLS = 120
const ROWS = 40

function startTui(cwd, args = []) {
  const term = new Terminal({ cols: COLS, rows: ROWS, allowProposedApi: true, scrollback: 2000 })
  const p = pty.spawn('cmd.exe', ['/d', '/c', 'codex', ...args], { name: 'xterm-256color', cols: COLS, rows: ROWS, cwd, env: process.env })
  p.onData((d) => term.write(d))
  const screen = () => {
    const b = term.buffer.active
    const lines = []
    for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true))
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  const visible = () => {
    const b = term.buffer.active
    const lines = []
    for (let i = b.viewportY; i < b.viewportY + ROWS; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '')
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  const waitFor = async (re, ms = 30000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (re.test(visible())) return true
      await sleep(250)
    }
    return false
  }
  return { p, term, screen, visible, waitFor, write: (s) => p.write(s), kill: () => p.kill() }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

module.exports = { startTui, sleep }
