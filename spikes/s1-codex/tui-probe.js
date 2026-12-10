// Start the real Codex TUI in a pseudo-terminal and dump what is visible.
const pty = require('node-pty')
const fs = require('fs')
const strip = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*(\x07|\x1b\)/g, '').replace(/\x1b[()][A-Z0-9]/g, '').replace(/\x1b[=>]/g, '')
const p = pty.spawn('cmd.exe', ['/d', '/c', 'codex'], { name: 'xterm-256color', cols: 120, rows: 40, cwd: __dirname + '\proj', env: process.env })
let raw = ''
p.onData((d) => { raw += d })
const wait = Number(process.argv[2] || 12000)
setTimeout(() => {
  fs.writeFileSync(__dirname + '/tui-raw.log', raw)
  const text = strip(raw).split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean)
  console.log(text.slice(-40).join('\n'))
  console.log('PID', p.pid)
  p.kill()
  process.exit(0)
}, wait)
