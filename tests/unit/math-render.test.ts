import fs from 'node:fs'
import path from 'node:path'
import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { mathOptions } from '../../src/renderer/src/markdown-math'

// Regression (2026-12-05): a three-row matrix in the Pi CLI session 「讲解下这个题」 kept one-line brackets.
// MathML-only output made the browser stretch `<mo fence>` itself, which needs a system math font with an
// OpenType MATH table; the reporter's Windows resolved `math` to Noto Sans SC, so nothing stretched.
const THREE_ROWS = String.raw`\begin{pmatrix}10&-2&-2\\-2&10&-1\\-1&-2&3\end{pmatrix}`

describe('math rendering', () => {
  it('draws the matrix fences itself instead of leaving them to browser MathML', () => {
    const html = katex.renderToString(THREE_ROWS, mathOptions(true))
    // Visible copy: KaTeX's own sized delimiters on both sides of the three-row array.
    expect(html).toContain('class="katex-html"')
    expect(html).toContain('class="mtable"')
    expect(html.match(/class="delimsizing mult"/g)).toHaveLength(2)
    expect(html).toContain('<svg')
    // The MathML copy stays for accessibility only, inside the visually hidden container.
    expect(html).toMatch(/class="katex-mathml"><math/)
  })

  it('keeps inline formulas in the same output mode', () => {
    const html = katex.renderToString(String.raw`x^{(k)}`, mathOptions(false))
    expect(html).toContain('class="katex-html"')
    expect(html).not.toContain('katex-display')
  })

  it('keeps untrusted TeX disabled', () => {
    expect(mathOptions(true)).toMatchObject({ displayMode: true, trust: false })
    // \href, \url and \includegraphics are refused as text: no link, no image, nothing fetched.
    for (const tex of [String.raw`\href{https://example.com}{x}`, String.raw`\url{https://example.com}`, String.raw`\includegraphics[height=1em]{x.png}`]) {
      const html = katex.renderToString(tex, mathOptions(false))
      expect(html).not.toMatch(/<a\b|<img\b/)
      expect(html).toContain('mathcolor="#cc0000"')
    }
  })

  it('bundles the KaTeX stylesheet, so the fonts and delimiter rules ship with the app', () => {
    const main = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/main.ts'), 'utf8')
    expect(main).toContain("import 'katex/dist/katex.css'")
  })
})
