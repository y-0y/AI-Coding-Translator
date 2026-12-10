import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps console and provider mutations out of both Electron IPC surfaces', () => {
  const main = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const preload = readFileSync(new URL('../../src/preload/index.ts', import.meta.url), 'utf8')
  for (const channel of ['project:choose', 'session:launchCodex', 'session:launchClaude', 'input:send', 'input:translate', 'session:renameCodex', 'session:copyCommand', 'session:attach', 'session:switch']) {
    expect(main).not.toContain("'" + channel + "'")
    expect(preload).not.toContain("'" + channel + "'")
  }
  expect(main).not.toContain('startHookServer')
  expect(main).toContain("'session:attachLog'")
  expect(preload).toContain("'session:attachLog'")
})
