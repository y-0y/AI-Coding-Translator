import { expect, it } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import TimelineCard from '../../src/renderer/src/components/TimelineCard.vue'
import type { OperationEvent } from '../../src/shared/types'

const event: OperationEvent = {
  id: 'prompt',
  sessionId: 'session',
  sessionGeneration: 1,
  agent: 'codex',
  source: 'codex-session-log',
  evidence: 'structured',
  upstreamId: 'turn',
  sequence: 1,
  revision: 1,
  observedAt: 0,
  kind: 'turn',
  executionState: 'completed',
  originalText: '# Files mentioned by the user\n\n## My request\nCheck `README.md`.',
  finalized: true
}

it('renders Markdown in both the translated question and the original', async () => {
  const html = await renderToString(h(TimelineCard, {
    item: {
      event,
      translation: {
        status: 'success', tier: 'T2',
        segments: [{ t: 'text', v: '# 用户提及的文件\n\n## 我的请求\n检查 `README.md`。' }]
      }
    }
  }))
  expect(html).toContain('>用户提及的文件</h1>')
  expect(html).toContain('>我的请求</h2>')
  expect(html).toContain('>Files mentioned by the user</h1>')
  expect(html).toContain('>My request</h2>')
  expect(html.match(/<code>README\.md<\/code>/g)).toHaveLength(2)
})

it('renders Markdown in a question without a translation', async () => {
  const html = await renderToString(h(TimelineCard, {
    item: { event, translation: { status: 'not-needed' } }
  }))
  expect(html).toContain('>My request</h2>')
  expect(html).not.toContain('Codex 收到的原文')
})

it('keeps an image-only question visible without an empty text bubble', async () => {
  const html = await renderToString(h(TimelineCard, {
    item: {
      event: { ...event, originalText: '', images: [{ src: 'data:image/png;base64,AA==' }] },
      translation: { status: 'not-needed' }
    }
  }))
  expect(html).toContain('class="prompt-images"')
  expect(html).toContain('src="data:image/png;base64,AA=="')
  expect(html).not.toContain('class="bubble"')
})
