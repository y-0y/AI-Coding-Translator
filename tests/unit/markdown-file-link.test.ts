import { expect, it } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import MarkdownView from '../../src/renderer/src/components/MarkdownView.vue'

it('renders Codex output references as preview cards, including paths with spaces and Chinese characters', async () => {
  const source = '已保存。\n\n:codex-file-citation{path="C:/项目 资料/报告 #2.docx" purpose="output"}'
  const html = await renderToString(h(MarkdownView, { source, previewLinks: true }))
  expect(html).toContain('class="md-file-card"')
  expect(html).toContain('报告 #2.docx')
  expect(html).toContain('打开预览')
  expect(html).toContain('打开方式')
  expect(html).not.toContain(':codex-file-citation')
})

it('does not turn code examples or external citations into file cards', async () => {
  const source = '`:codex-file-citation{path="report.md"}`\n\n:codex-file-citation{path="https://example.com/report.pdf" purpose="output"}'
  const html = await renderToString(h(MarkdownView, { source, previewLinks: true }))
  expect(html).not.toContain('class="md-file-card"')
  expect(html).toContain(':codex-file-citation')
})

it('renders local file links as preview buttons while keeping web links non-navigable', async () => {
  const html = await renderToString(h(MarkdownView, {
    source: '[报告](C:/项目/报告.md) [网站](https://example.com)',
    previewLinks: true
  }))
  expect(html).toContain('class="md-file-link"')
  expect(html).toContain('class="md-link"')
  expect(html).not.toContain('<a ')
})

it('renders explicit anchors as targets and fragment links as internal navigation', async () => {
  const html = await renderToString(h(MarkdownView, {
    source: '[跳转](#section)\n\n<a id="section"></a>\n\n## 标题',
    previewLinks: true
  }))
  expect(html).toContain('data-md-anchor="section"')
  expect(html).toContain('class="md-anchor-link"')
  expect(html).not.toContain('&lt;a id=')
})
