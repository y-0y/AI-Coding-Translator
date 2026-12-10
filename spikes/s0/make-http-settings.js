const fs = require('fs');
const ev = ['SessionStart','SessionEnd','UserPromptSubmit','PreToolUse','PostToolUse','PostToolUseFailure','PermissionRequest','PermissionDenied','Notification','Stop','StopFailure','SubagentStart','SubagentStop','MessageDisplay'];
const hooks = {};
for (const e of ev) hooks[e] = [{ hooks: [{ type: 'http', url: `http://127.0.0.1:47123/h/TOKEN123/${e}`, timeout: 3 }] }];
fs.writeFileSync(__dirname + '/http-settings.json', JSON.stringify({ hooks }, null, 2));
