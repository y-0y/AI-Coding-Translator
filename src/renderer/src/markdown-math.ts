import type { KatexOptions } from 'katex'
import type MarkdownIt from 'markdown-it'

/**
 * KaTeX options for every formula. MathML-only output left fence stretching to the browser, which needs a
 * system math font with an OpenType MATH table; without one (`math` resolved to Noto Sans SC on the reporter's
 * Windows machine) a three-row matrix kept one-line brackets. The default HTML output draws the delimiters
 * itself with the bundled KaTeX fonts and inline SVG, so it does not depend on the machine.
 */
export const mathOptions = (display: boolean): KatexOptions => ({ displayMode: display, trust: false, strict: 'ignore' })

export function registerMarkdownMath(md: InstanceType<typeof MarkdownIt>): void {
  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const { src, pos, posMax } = state
    const pair = src.slice(pos, pos + 2)
    const open = pair === '\\(' || pair === '\\[' ? pair : src[pos] === '$' && pair !== '$$' ? '$' : ''
    if (!open) return false
    const close = open === '\\(' ? '\\)' : open === '\\[' ? '\\]' : '$'
    const start = pos + open.length
    if (open === '$' && /\s/.test(src[start] ?? ' ')) return false
    for (let end = start; end < posMax && src[end] !== '\n'; end++) {
      if (src.startsWith(close, end) && end + close.length <= posMax) {
        if (end === start || (open === '$' && (/\s/.test(src[end - 1]) || /[\d$]/.test(src[end + 1] ?? '')))) return false
        if (!silent) {
          const token = state.push('math_inline', 'span', 0)
          token.content = src.slice(start, end)
          token.markup = open
        }
        state.pos = end + close.length
        return true
      }
      if (src[end] === '\\') end++
    }
    return false
  })

  md.block.ruler.before('fence', 'math_block', (state, start, end, silent) => {
    if (state.sCount[start] - state.blkIndent >= 4) return false
    const line = (i: number): string => state.src.slice(state.bMarks[i] + state.tShift[i], state.eMarks[i]).trimEnd()
    const first = line(start)
    const open = first.slice(0, 2)
    if (open !== '$$' && open !== '\\[') return false
    const close = open === '$$' ? '$$' : '\\]'
    const parts = [first.slice(open.length)]
    let last = start
    while (!parts[parts.length - 1].endsWith(close)) {
      if (++last >= end || (state.sCount[last] < state.blkIndent && line(last))) return false
      parts.push(line(last))
    }
    parts[parts.length - 1] = parts[parts.length - 1].slice(0, -close.length)
    const tex = parts.join('\n').trim()
    if (!tex) return false
    if (silent) return true
    const token = state.push('math_block', 'div', 0)
    token.content = tex
    token.markup = open
    token.block = true
    token.map = [start, last + 1]
    state.line = last + 1
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
}
