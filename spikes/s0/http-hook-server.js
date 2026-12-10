const http = require('http'); const fs = require('fs');
const out = __dirname + '/http-hook-log.jsonl'; fs.writeFileSync(out, '');
http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d);
  req.on('end', () => { res.writeHead(204).end(); fs.appendFileSync(out, JSON.stringify({ at: Date.now(), url: req.url, body: JSON.parse(b || '{}') }) + '\n'); });
}).listen(47123, '127.0.0.1', () => console.log('listening'));
setTimeout(() => process.exit(0), 170000);
