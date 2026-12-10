import { describe, expect, it } from 'vitest'
import { parseMarkdown, type MdNode } from '../../src/renderer/src/markdown'

// The translated answer from the user's screenshot (2026-11-03 22:02).
const REAL = [
  '此文件夹包含两个用于修复 **Claude Code HUD status bar** 的文件：',
  '',
  '| 文件 | 用途 |',
  '|---|---|',
  '| `fix-hud.cmd` | 使用 Node.js 运行 JavaScript 脚本的 Windows 启动器。 |',
  "| `fix-hud.js` | 恢复 Claude 的 `settings.json` 中的插件市场、插件启用状态和状态栏设置。 |",
  '',
  '该脚本会在修改设置前备份它们，验证结果，并在出现失败时尝试恢复备份。'
].join('\n')

/** Collect element tags in document order. */
function tags(nodes: MdNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'el') {
      out.push(n.tag)
      tags(n.children, out)
    }
  }
  return out
}

/** Concatenate all text. */
function text(nodes: MdNode[]): string {
  return nodes.map((n) => (n.type === 'text' ? n.text : text(n.children))).join('')
}

function find(nodes: MdNode[], tag: string): Array<MdNode & { type: 'el' }> {
  const out: Array<MdNode & { type: 'el' }> = []
  for (const n of nodes) {
    if (n.type !== 'el') continue
    if (n.tag === tag) out.push(n)
    out.push(...find(n.children, tag))
  }
  return out
}

describe('parseMarkdown', () => {
  it('renders the real answer: bold, a 2-column table with inline code, paragraphs', () => {
    const tree = parseMarkdown(REAL)
    expect(find(tree, 'strong').map((n) => text(n.children))).toEqual(['Claude Code HUD status bar'])
    const table = find(tree, 'table')
    expect(table).toHaveLength(1)
    expect(find(table, 'th').map((n) => text(n.children))).toEqual(['文件', '用途'])
    expect(find(table, 'tr')).toHaveLength(3)
    expect(find(table, 'code').map((n) => text(n.children))).toEqual(['fix-hud.cmd', 'fix-hud.js', 'settings.json'])
    expect(text(tree)).not.toContain('**')
    expect(text(tree)).not.toContain('|---|')
  })

  it('keeps raw HTML as visible text — never as elements', () => {
    const tree = parseMarkdown('Hi <script>alert(1)</script> <img src=x onerror=alert(1)> <b>bold</b>')
    expect(text(tree)).toContain('<script>alert(1)</script>')
    expect(tags(tree)).toEqual(['p'])
  })

  it('never produces links: href only as a tooltip, even for javascript:', () => {
    const tree = parseMarkdown('[safe](https://example.com) [bad](javascript:alert(1)) <https://auto.example>')
    expect(tags(tree)).not.toContain('a')
    const links = find(tree, 'span').filter((n) => n.attrs?.class === 'md-link')
    expect(links[0].attrs?.title).toBe('https://example.com')
    expect(links.some((l) => (l.attrs?.title ?? '').startsWith('javascript:'))).toBe(false) // markdown-it rejects it
  })

  it('only ever emits allowlisted tags and attributes', () => {
    const tree = parseMarkdown('# T\n\n> q\n\n1. a\n2. b\n\n- x\n  - y\n\n---\n\n```ts\nconst a = 1\n```\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n~~s~~ *e* ![img](http://x/y.png)')
    const allowed = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'em', 's', 'code', 'pre', 'hr', 'br', 'span'])
    for (const t of tags(tree)) expect(allowed.has(t)).toBe(true)
    const attrNames = new Set<string>()
    const walk = (ns: MdNode[]): void => ns.forEach((n) => n.type === 'el' && (Object.keys(n.attrs ?? {}).forEach((k) => attrNames.add(k)), walk(n.children)))
    walk(tree)
    for (const a of attrNames) expect(['class', 'title', 'start', 'data-md-anchor']).toContain(a)
    expect(find(tree, 'pre').map((n) => text(n.children))).toEqual(['const a = 1'])
    expect(find(tree, 'td').map((n) => n.attrs?.class)).toEqual(['align-center', 'align-right'])
  })

  it('keeps single line breaks of CLI-style text', () => {
    expect(tags(parseMarkdown('line one\nline two'))).toEqual(['p', 'br'])
  })

  it('preserves TeX for formulas in headings, table cells and a block matrix', () => {
    const source = [
      '## 误差向量 $e^{(k)}$', '',
      '| 写法 | 含义 |', '|---|---|', '| $x^*$ | 第 $k$ 步 |', '',
      '$$', String.raw`e^{(k)}=\begin{pmatrix}x_1\\x_2\end{pmatrix}`, '$$', '',
      String.raw`也支持 \(x_i\) 和 \[\frac{a}{b}\]。`
    ].join('\n')
    const tree = parseMarkdown(source)
    expect(tags(tree)).toContain('table')
    expect(find(tree, 'span').filter((n) => n.attrs?.class === 'md-math').map((n) => text(n.children)))
      .toEqual(['e^{(k)}', 'x^*', 'k', 'x_i', String.raw`\frac{a}{b}`])
    expect(find(tree, 'div').filter((n) => n.attrs?.class === 'md-math-block').map((n) => text(n.children)))
      .toEqual([String.raw`e^{(k)}=\begin{pmatrix}x_1\\x_2\end{pmatrix}`])
  })

  it('keeps escaped dollars, unmatched dollars, costs and fenced formulas literal', () => {
    const tree = parseMarkdown([String.raw`\$x\$ and $5 to $10`, '', '`$x$`', '', '$unclosed', '', '```tex', '$$ x $$', '```'].join('\n'))
    expect(find(tree, 'span').filter((n) => n.attrs?.class === 'md-math')).toHaveLength(0)
    expect(text(tree)).toContain('$x$ and $5 to $10')
    expect(text(tree)).toContain('$unclosed')
    expect(text(tree)).toContain('$$ x $$')
  })
})
