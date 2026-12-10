import json, sys
KEEP = ('item/', 'turn/', 'thread/', 'serverRequest/')
DROP = ('thread/tokenUsage/updated',)
def san(o):
    if isinstance(o, str): return o.replace('27837', 'dev')
    if isinstance(o, list): return [san(x) for x in o]
    if isinstance(o, dict): return {k: san(v) for k, v in o.items()}
    return o
for src, dst in [('spikes/s1-codex/observer-log-declined.jsonl', 'tests/fixtures/codex-app-server/approval-declined.jsonl'),
                 ('spikes/s1-codex/observer-log-approved.jsonl', 'tests/fixtures/codex-app-server/filechange-approved.jsonl')]:
    rows = []
    for l in open(src, encoding='utf-8'):
        r = json.loads(l)
        if r['kind'] == 'thread-read' and not rows:
            pass
        if r['kind'] not in ('notification', 'server-request'): continue
        m = r['msg']; meth = m.get('method', '')
        if not meth.startswith(KEEP) or meth in DROP: continue
        rows.append(json.dumps(san(m), ensure_ascii=False))
    open(dst, 'w', encoding='utf-8').write('\n'.join(rows) + '\n')
    print(dst, len(rows))
