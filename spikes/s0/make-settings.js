const path = require('path');
const fs = require('fs');
const p = path.resolve(__dirname, 'capture-hook.js').split(path.sep).join('/');
const cmd = `node "${p}"`;
const ev = ['SessionStart','SessionEnd','UserPromptSubmit','PreToolUse','PostToolUse','Notification','Stop','SubagentStop','PermissionRequest','PostToolUseFailure'];
const withMatcher = new Set(['PreToolUse','PostToolUse','PermissionRequest','PostToolUseFailure']);
const hooks = {};
for (const e of ev) {
  const h = { hooks: [{ type: 'command', command: cmd, timeout: 5 }] };
  if (withMatcher.has(e)) h.matcher = '*';
  hooks[e] = [h];
}
fs.writeFileSync(path.join(__dirname, 'spike-settings.json'), JSON.stringify({ hooks }, null, 2));
