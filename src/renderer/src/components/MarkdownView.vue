<script lang="ts">
// Renders the allowlisted tree from parseMarkdown() with h(); no v-html anywhere.
import { computed, defineComponent, h, withDirectives, type Directive, type DirectiveBinding, type VNode } from 'vue'
import katex from 'katex'
import { ChevronDown, FileText } from 'lucide-vue-next'
import { parseMarkdown, type MdNode } from '../markdown'
import { mathOptions } from '../markdown-math'
import MarkdownImage from './MarkdownImage.vue'

type MathContent = { tex: string; display: boolean; raw: string }

function renderMath(element: HTMLElement, { value, oldValue }: DirectiveBinding<MathContent>): void {
  if (oldValue?.tex === value.tex && oldValue.display === value.display) return
  try {
    katex.render(value.tex, element, mathOptions(value.display))
  } catch (error) {
    if (!(error instanceof katex.ParseError)) throw error
    element.textContent = value.raw
  }
}

const math: Directive<HTMLElement, MathContent> = { mounted: renderMath, updated: renderMath }

function render(nodes: MdNode[], openFile: (target: string) => void, fileMenu: (target: string) => void, previewLinks: boolean, sessionId: string, baseFile: string): Array<VNode | string> {
  return nodes.map((n) => {
    if (n.type === 'text') return n.text
    if (n.attrs?.class === 'md-math' || n.attrs?.class === 'md-math-block') {
      const content = { tex: n.children.map((child) => child.type === 'text' ? child.text : '').join(''), display: n.tag === 'div', raw: n.attrs.title }
      return withDirectives(h(n.tag, { class: n.attrs.class }), [[math, content]])
    }
    if (previewLinks && n.attrs?.class === 'md-file-citation') {
      const file = n.attrs.title
      const name = file.split(/[\\/]/).pop()
      // The existing preview API accepts Markdown link destinations and decodes them once.
      const target = file.replaceAll('%', '%25').replaceAll('#', '%23')
      return h('span', { class: 'md-file-card', title: file, onContextmenu: (event: MouseEvent) => { event.preventDefault(); fileMenu(target) } }, [
        h('button', { type: 'button', class: 'md-file-card-main', onClick: () => openFile(target) }, [
          h(FileText, { 'aria-hidden': 'true' }),
          h('span', { class: 'md-file-card-text' }, [
            h('span', { class: 'md-file-card-name' }, name),
            h('span', { class: 'md-file-card-hint' }, '打开预览')
          ])
        ]),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm md-file-card-menu', onClick: () => fileMenu(target) }, [
          '打开方式', h(ChevronDown, { 'aria-hidden': 'true' })
        ])
      ])
    }
    if (n.attrs?.class === 'md-image' && sessionId && baseFile && n.attrs.title && !/^[a-z]+:\/\//i.test(n.attrs.title)) {
      const alt = n.children.map((child) => child.type === 'text' ? child.text : '').join('')
      return h(MarkdownImage, { target: n.attrs.title, sessionId, baseFile, alt })
    }
    const target = n.attrs?.class === 'md-link' ? n.attrs.title : undefined
    const local = target && !/^(?:https?|mailto|javascript):/i.test(target)
    const children = n.children.length ? render(n.children, openFile, fileMenu, previewLinks, sessionId, baseFile) : undefined
    if (target?.startsWith('#') && previewLinks) {
      return h('button', { type: 'button', class: 'md-anchor-link', title: target, onClick: (event: MouseEvent) => {
        let id: string
        try { id = decodeURIComponent(target.slice(1)) } catch { id = target.slice(1) }
        const root = (event.currentTarget as HTMLElement).closest('.md')
        const anchor = [...(root?.querySelectorAll<HTMLElement>('[data-md-anchor]') ?? [])].find((element) => element.dataset.mdAnchor === id)
        anchor?.scrollIntoView({ block: 'start' })
      } }, children)
    }
    return local && previewLinks
      ? h('button', { type: 'button', class: 'md-file-link', title: target, onClick: () => openFile(target), onContextmenu: (event: MouseEvent) => { event.preventDefault(); fileMenu(target) } }, children)
      : h(n.tag, n.attrs ?? {}, children)
  })
}

export default defineComponent({
  name: 'MarkdownView',
  props: { source: { type: String, required: true }, previewLinks: { type: Boolean, default: false }, sessionId: { type: String, default: '' }, baseFile: { type: String, default: '' } },
  emits: { openFile: (_target: string) => true, fileMenu: (_target: string) => true },
  setup(props, { emit }) {
    const tree = computed(() => parseMarkdown(props.source))
    return () => h('div', { class: 'md' }, render(tree.value, (target) => emit('openFile', target), (target) => emit('fileMenu', target), props.previewLinks, props.sessionId, props.baseFile))
  }
})
</script>
