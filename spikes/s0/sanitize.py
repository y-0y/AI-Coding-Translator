import json, sys
def san(o):
    if isinstance(o, str): return o.replace('27837', 'dev')
    if isinstance(o, list): return [san(x) for x in o]
    if isinstance(o, dict): return {k: san(v) for k, v in o.items()}
    return o
for src, dst, key in [('spikes/s0/hook-log.jsonl','tests/fixtures/claude-hooks/read-bash-session.jsonl','payload'),
                      ('spikes/s0/http-hook-log.jsonl','tests/fixtures/claude-hooks/permission-session.jsonl','body')]:
    rows = [json.dumps(san(json.loads(l)[key]), ensure_ascii=False) for l in open(src, encoding='utf-8')]
    open(dst, 'w', encoding='utf-8').write('\n'.join(rows) + '\n')
    print(dst, len(rows))
