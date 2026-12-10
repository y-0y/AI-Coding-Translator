import { describe, expect, it, vi } from 'vitest'
import { ClaudeSource } from '../../src/main/sources/claude/claude-source'
import { loadFixture } from '../helpers'

describe('ClaudeSource (a Claude Code session in the session manager)', () => {
  it('goes joining -> connected -> ended from real hook payloads, and exposes the Claude session id', () => {
    const onUpdate = vi.fn()
    const src = new ClaudeSource('s1', onUpdate)
    expect(src.link).toBe('joining') // launched, nothing submitted yet
    const payloads = loadFixture('claude-hooks', 'read-bash-session.jsonl')
    src.handle(payloads[1]) // UserPromptSubmit
    expect(src.link).toBe('connected')
    expect(src.threadId).toBe(payloads[1].session_id)
    for (const p of payloads.slice(2)) src.handle(p)
    expect(src.link).toBe('ended')
    expect(onUpdate).toHaveBeenCalled()
  })

  it('marks the user turn as a real question (has an upstream id) so it renders as the bilingual bubble', () => {
    const src = new ClaudeSource('s2', () => {})
    const prompt = loadFixture('claude-hooks', 'read-bash-session.jsonl').find((p) => p.hook_event_name === 'UserPromptSubmit')!
    src.handle(prompt)
    const turn = src.mapper.snapshot().find((i) => i.event.kind === 'turn')!
    expect(turn.event.upstreamId).toBe(prompt.prompt_id)
    expect(turn.event.originalText).toBe(prompt.prompt)
    expect(turn.event.agent).toBe('claude')
  })

  it('ignores payloads after stop()', () => {
    const onUpdate = vi.fn()
    const src = new ClaudeSource('s3', onUpdate)
    src.stop()
    src.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'x', prompt: 'hi' })
    expect(onUpdate).not.toHaveBeenCalled()
    expect(src.mapper.snapshot()).toEqual([])
  })
})
