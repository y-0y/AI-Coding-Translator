// S0 spike: append hook stdin payload to a JSONL log. Always exit 0, never write stdout.
const fs = require('fs');
const path = require('path');
const t0 = Date.now();
let buf = '';
process.stdin.on('data', (d) => (buf += d));
process.stdin.on('end', () => {
  try {
    const rec = { at: t0, payload: JSON.parse(buf) };
    fs.appendFileSync(path.join(__dirname, 'hook-log.jsonl'), JSON.stringify(rec) + '\n');
  } catch {}
  process.exit(0);
});
