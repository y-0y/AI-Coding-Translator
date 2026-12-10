import { describe, expect, it } from 'vitest'
import { hasTranslatableText, isMostlyChinese, protect, restore } from '../../src/main/translation/protector'

// The English answer from the user's real session (screenshot, 2026-11-03).
const REAL_ANSWER = [
  'This folder contains two files for repairing the **Claude Code HUD status bar**:',
  '',
  '| File | Purpose |',
  '|---|---|',
  '| `fix-hud.cmd` | Windows launcher that runs the JavaScript script using Node.js. |',
  "| `fix-hud.js` | Restores the plugin marketplace, plugin enablement, and status bar settings in Claude's `settings.json`. |",
  '',
  'The script backs up the settings before modifying them, verifies the result, and attempts to restore the backup if something fails.',
  '',
  'One caveat: although described as “additive only,” it overwrites the existing `statusLine` configuration whenever any of the three checks fails.',
  '',
  'There are no subfolders, README, dependency manifests, or tests. I only inspected the files; I did not run or modify anything.'
].join('\n')

function ok(text: string): { template: string; table: Map<string, string> } {
  const r = protect(text)
  if (!r.ok) throw new Error(r.reason)
  return r
}

describe('protector', () => {
  it('keeps a complete Codex file citation local and restores it exactly', () => {
    const citation = ':codex-file-citation{path="C:/项目 资料/报告 #2.docx" purpose="output"}'
    const text = 'Created the report.\n\n' + citation
    const { template, table } = ok(text)
    expect(template).not.toMatch(/codex-file-citation|项目|报告|purpose/)
    expect([...table.values()]).toContain(citation)
    expect(restore(template, table)).toEqual({ ok: true, text })
  })

  it('replaces inline code and file names in the real answer, keeping prose and Markdown', () => {
    const { template, table } = ok(REAL_ANSWER)
    for (const tech of ['fix-hud.cmd', 'fix-hud.js', 'settings.json', 'statusLine']) expect(template).not.toContain(tech)
    expect(template).toContain('| File | Purpose |')
    expect(template).toContain('I did not run or modify anything.')
    expect([...table.values()]).toContain('`fix-hud.cmd`')
    expect(hasTranslatableText(template)).toBe(true)
  })

  it('round-trips byte-identically when placeholders are kept (I3)', () => {
    const text = 'Run `npm test -- --grep "a|b"` in C:\\工作 目录\\src and open https://example.com/a?b=1, then edit ./src/app.ts and ~/.codex/config.toml.'
    const { template, table } = ok(text)
    const r = restore(template, table)
    expect(r).toEqual({ ok: true, text })
  })

  it('protects paths of different forms', () => {
    const { template } = ok('Read C:\\Users\\dev\\proj\\a.ts, \\\\server\\share\\x, ~/.claude/settings.json, ../lib/util and /usr/local/bin today.')
    expect(template).not.toMatch(/C:\\Users|\\\\server|~\/\.claude|\.\.\/lib|\/usr\/local/)
  })

  it('does not treat ordinary slashes as paths', () => {
    const { template } = ok('Use and/or, input/output, 2/3 of cases.')
    expect(template).toBe('Use and/or, input/output, 2/3 of cases.')
  })

  it('masks secrets and never restores them (I2)', () => {
    const text = 'Set OPENAI key sk-abcdefghijklmnopqrstuvwx and password=hunter22x then call with Bearer abcdefghijklmnopqrstuvwxyz012345.'
    const { template, table } = ok(text)
    expect(template).not.toMatch(/sk-abc|hunter22x|abcdefghijklmnopqrstuvwxyz012345/)
    const r = restore(template, table)
    expect(r.ok && r.text).not.toMatch(/sk-abc|hunter22x/)
    expect(r.ok && r.text).toContain('[已隐藏的敏感内容]')
  })

  it('does not mask ordinary words after "token:"', () => {
    const { template } = ok('The access token: expires after one hour.')
    expect(template).toContain('expires')
  })

  it('refuses private keys and reserved marker characters', () => {
    expect(protect('-----BEGIN OPENSSH PRIVATE KEY-----\nabc').ok).toBe(false)
    expect(protect('fake ⟦C0⟧ marker').ok).toBe(false)
  })

  it('rejects translations with missing, duplicated or unknown placeholders', () => {
    const { table } = ok('Edit `a.ts` and `b.ts`.')
    expect(restore('编辑 ⟦C0⟧。', table).ok).toBe(false)
    expect(restore('编辑 ⟦C0⟧ ⟦C0⟧ ⟦C1⟧。', table).ok).toBe(false)
    expect(restore('编辑 ⟦C0⟧ ⟦C1⟧ ⟦P9⟧。', table).ok).toBe(false)
    expect(restore('编辑 ⟦C1⟧ 和 ⟦C0⟧。', table)).toEqual({ ok: true, text: '编辑 `b.ts` 和 `a.ts`。' })
  })

  it('detects Chinese text, ignoring code and URLs', () => {
    expect(isMostlyChinese('脚本默认操作 `~/.claude/settings.json`，也支持 `CLAUDE_CONFIG_DIR`。')).toBe(true)
    expect(isMostlyChinese(REAL_ANSWER)).toBe(false)
    expect(isMostlyChinese('OK')).toBe(false)
  })

  it('reports when nothing translatable remains', () => {
    expect(hasTranslatableText(ok('`npm test`').template)).toBe(false)
  })
})
