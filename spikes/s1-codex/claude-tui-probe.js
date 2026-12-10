// Probe: what does the interactive Claude Code TUI show at startup (in an already-trusted parent folder)?
const fs = require('fs')
const path = require('path')
const pty = require('node-pty')
const { Terminal } = require('@xterm/headless')

const dir = path.join('C:\\Users\\27837\\Desktop\\translate', `act-claude-probe-${process.pid}`)
fs.mkdirSync(dir, { recursive: true })
const env = { ...process.env }
delete env.CLAUDECODE
delete env.CLAUDE_CODE_ENTRYPOINT
const term = new Terminal({ cols: 120, rows: 40, allowProposedApi: true })
const p = pty.spawn('cmd.exe', ['/d', '/c', 'claude', '--model', 'haiku'], { name: 'xterm-256color', cols: 120, rows: 40, cwd: dir, env })
p.onData((d) => term.write(d))
const visible = () => {
  const b = term.buffer.active
  const lines = []
  for (let i = b.viewportY; i < b.viewportY + 40; i++) lines.push(b.getLine(i)?.translateToString(true) ?? '')
  return lines.filter((l) => l.trim()).join('\n')
}
setTimeout(() => {
  console.log(visible())
  p.kill()
  setTimeout(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    process.exit(0)
  }, 1500)
}, 12000)
