import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MAX_BODY_BYTES, startHookServer, type HookServer } from '../../src/main/sources/claude/hook-server'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345'

describe('hook server (I1: immediate empty 204, never a decision)', () => {
  let server: HookServer
  const received: Array<{ token: string; payload: unknown }> = []

  beforeAll(async () => {
    server = await startHookServer((token, payload) => received.push({ token, payload }))
  })
  afterAll(() => server.close())

  const post = (url: string, body: string): Promise<Response> =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })

  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

  it('binds to loopback only', () => {
    expect(server.urlFor(TOKEN)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/h\//)
  })

  it('answers 204 with an empty body and forwards the payload', async () => {
    const t = performance.now()
    const res = await post(server.urlFor(TOKEN), JSON.stringify({ hook_event_name: 'PreToolUse' }))
    const elapsed = performance.now() - t
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(elapsed).toBeLessThan(200)
    await settle()
    expect(received.at(-1)).toEqual({ token: TOKEN, payload: { hook_event_name: 'PreToolUse' } })
  })

  it('still answers 204 but drops malformed JSON, bad paths, short tokens and oversized bodies', async () => {
    const before = received.length
    const base = server.urlFor(TOKEN).replace(/\/h\/.*$/, '')
    for (const res of await Promise.all([
      post(server.urlFor(TOKEN), '{not json'),
      post(`${base}/other`, '{}'),
      post(`${base}/h/short`, '{}'),
      post(server.urlFor(TOKEN), JSON.stringify({ big: 'x'.repeat(MAX_BODY_BYTES + 10) }))
    ])) {
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
    }
    await settle()
    expect(received.length).toBe(before)
  })
})
