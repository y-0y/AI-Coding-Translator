// Probe the framing of `codex app-server proxy`: send a JSON-RPC initialize line, dump raw replies.
const { spawn } = require('child_process')
const child = spawn('cmd.exe', ['/d', '/c', 'codex', 'app-server', 'proxy'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
child.stdout.on('data', (d) => console.log('STDOUT', JSON.stringify(String(d).slice(0, 600))))
child.stderr.on('data', (d) => console.log('STDERR', JSON.stringify(String(d).slice(0, 600))))
child.on('exit', (c) => console.log('EXIT', c))
const msg = JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'act-spike', title: null, version: '0.0.1' }, capabilities: { experimentalApi: false, requestAttestation: false } } })
child.stdin.write(msg + '\n')
setTimeout(() => {
  console.log('--- timeout, killing proxy pid', child.pid)
  child.kill()
  process.exit(0)
}, 8000)
