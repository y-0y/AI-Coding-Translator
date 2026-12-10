// Safe Markdown: markdown-it tokens -> a tree of allowlisted elements. Nothing is ever inserted as raw HTML.
// Raw HTML in the source stays visible text; links are shown as text (address in the tooltip), never navigable.
import MarkdownIt from 'markdown-it'
import { CODEX_FILE_CITATION } from '../../shared/codex-file-citation'
import { registerMarkdownMath } from './markdown-math'

type Token = ReturnType<InstanceType<typeof MarkdownIt>['parse']>[number]

const attr = (t: Token, name: string): string | undefined => {
  const v = t.attrGet(name)
  return v == null ? undefined : String(v)
}

export type MdNode =
  | { type: 'text'; text: string }
  | { type: 'el'; tag: AllowedTag; attrs?: Record<string, string>; children: MdNode[] }

const ALLOWED_TAGS = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'em', 's', 'code', 'pre', 'hr', 'br', 'span', 'div'
] as const
export type AllowedTag = (typeof ALLOWED_TAGS)[number]
const ALLOWED = new Set<string>(ALLOWED_TAGS)

// html: false -> raw HTML becomes text tokens; breaks: true -> single newlines are line breaks (CLI output style).
const md = new MarkdownIt({ html: false, linkify: false, breaks: true, typographer: false })
registerMarkdownMath(md)
const validateLink = md.validateLink.bind(md)
md.validateLink = (url) => /^file:\/\//i.test(url) || validateLink(url)

const citationAtCursor = new RegExp('^' + CODEX_FILE_CITATION.source)
md.inline.ruler.before('text', 'codex_file_citation', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 58 || state.linkLevel > 0) return false
  const match = citationAtCursor.exec(state.src.slice(state.pos, state.posMax))
  if (!match) return false
  const file = match[1]
  if (!file.trim() || /^[\\/]{2}/.test(file) || (/^[a-z][a-z\d+.-]*:/i.test(file) && !/^[a-z]:[\\/]/i.test(file))) return false
  if (!silent) {
    const token = state.push('codex_file_citation', 'span', 0)
    token.attrSet('title', file)
    token.content = match[0]
  }
  state.pos += match[0].length
  return true
})

export function parseMarkdown(source: string): MdNode[] {
  const nodes = build(md.parse(source, {}))
  const used = new Map<string, number>()
  for (const node of nodes) {
    if (node.type !== 'el' || !/^h[1-6]$/.test(node.tag)) continue
    const text = (items: MdNode[]): string => items.map((item) => item.type === 'text' ? item.text : text(item.children)).join('')
    const slug = text(node.children).trim().toLowerCase().replace(/[^\p{L}\p{N}_\-\s]/gu, '').replace(/\s/g, '-')
    if (!slug) continue
    const count = used.get(slug) ?? 0
    used.set(slug, count + 1)
    node.attrs = { ...node.attrs, 'data-md-anchor': count ? `${slug}-${count}` : slug }
  }
  return nodes
}

function build(tokens: Token[]): MdNode[] {
  const root: MdNode[] = []
  const stack: Array<{ children: MdNode[] }> = [{ children: root }]
  const top = (): MdNode[] => stack[stack.length - 1].children

  for (const t of tokens) {
    if (t.nesting === 1) {
      const el = openElement(t)
      top().push(el)
      stack.push(el)
      continue
    }
    if (t.nesting === -1) {
      if (stack.length > 1) stack.pop()
      continue
    }
    top().push(...leaf(t))
  }
  return root
}

function openElement(t: Token): MdNode & { type: 'el' } {
  if (t.type === 'link_open') {
    // Not clickable: the text stays, the address is only a tooltip.
    return { type: 'el', tag: 'span', attrs: { class: 'md-link', title: attr(t, 'href') ?? '' }, children: [] }
  }
  const tag = (ALLOWED.has(t.tag) ? t.tag : 'span') as AllowedTag
  const attrs: Record<string, string> = {}
  const align = /text-align:(left|center|right)/.exec(attr(t, 'style') ?? '')?.[1]
  if (align) attrs.class = `align-${align}`
  const start = attr(t, 'start')
  if (tag === 'ol' && start && /^\d+$/.test(start)) attrs.start = start
  return { type: 'el', tag, attrs: Object.keys(attrs).length ? attrs : undefined, children: [] }
}

function leaf(t: Token): MdNode[] {
  switch (t.type) {
    case 'math_inline':
    case 'math_block': {
      const block = t.type === 'math_block'
      const close = t.markup === '\\(' ? '\\)' : t.markup === '\\[' ? '\\]' : t.markup
      return [{
        type: 'el', tag: block ? 'div' : 'span',
        attrs: { class: block ? 'md-math-block' : 'md-math', title: t.markup + t.content + close },
        children: [{ type: 'text', text: t.content }]
      }]
    }
    case 'codex_file_citation':
      return [{ type: 'el', tag: 'span', attrs: { class: 'md-file-citation', title: attr(t, 'title')! }, children: [{ type: 'text', text: t.content }] }]
    case 'inline':
      return build(t.children ?? [])
    case 'text': {
      const parts: MdNode[] = []
      const pattern = /<a\s+id=(["'])([^"'<>]+)\1\s*>\s*<\/a\s*>/gi
      let last = 0
      for (const match of t.content.matchAll(pattern)) {
        if (match.index > last) parts.push({ type: 'text', text: t.content.slice(last, match.index) })
        parts.push({ type: 'el', tag: 'span', attrs: { 'data-md-anchor': match[2] }, children: [] })
        last = match.index + match[0].length
      }
      if (last < t.content.length) parts.push({ type: 'text', text: t.content.slice(last) })
      return parts
    }
    case 'html_inline':
    case 'html_block':
      return [{ type: 'text', text: t.content }]
    case 'code_inline':
      return [{ type: 'el', tag: 'code', children: [{ type: 'text', text: t.content }] }]
    case 'fence':
    case 'code_block':
      return [{ type: 'el', tag: 'pre', children: [{ type: 'el', tag: 'code', children: [{ type: 'text', text: t.content.replace(/\n$/, '') }] }] }]
    case 'softbreak':
    case 'hardbreak':
      return [{ type: 'el', tag: 'br', children: [] }]
    case 'hr':
      return [{ type: 'el', tag: 'hr', children: [] }]
    case 'image':
      return [{ type: 'el', tag: 'span', attrs: { class: 'md-image', title: attr(t, 'src') ?? '' }, children: [{ type: 'text', text: t.content || attr(t, 'alt') || '' }] }]
    default:
      return t.content ? [{ type: 'text', text: t.content }] : []
  }
}
