// Read-only diagnosis of a stuck join: lists loaded threads and reads them (no thread/resume).
// Usage: node diagnose-thread.js <threadId> <projectDir>
const fs = require('fs')
const path = require('path')
const { startObserver } = require('./observer')

const [threadId, projectDir] = process.argv.slice(2)
const o = startObserver(() => {})
const timer = setTimeout(() => {
  console.log('TIMEOUT')
  o.close()
  process.exit(1)
}, 20000)

;(async () => {
  await o.request('initialize', { clientInfo: { name: 'act-diagnose', title: null, version: '0' }, capabilities: { experimentalApi: false, requestAttestation: false } })
  await o.notify('initialized', {})
  const loaded = await o.request('thread/loaded/list', {})
  const ids = loaded.result?.data ?? []
  console.log('loaded threads:', ids.length)
  for (const id of ids) {
    const r = await o.request('thread/read', { threadId: id })
    const t = r.result?.thread ?? {}
    const sameDir = typeof t.cwd === 'string' && t.cwd.toLowerCase() === String(projectDir).toLowerCase()
    if (!sameDir && id !== threadId) continue
    const rolloutExists = t.path ? fs.existsSync(t.path) : null
    console.log(JSON.stringify({
      id,
      target: id === threadId,
      createdAt: t.createdAt,
      createdLocal: t.createdAt ? new Date(Number(t.createdAt) * 1000).toLocaleTimeString() : null,
      ephemeral: t.ephemeral,
      parent: t.parentThreadId,
      source: t.source,
      threadSource: t.threadSource,
      status: t.status,
      path: t.path ? path.basename(t.path) : t.path,
      rolloutExists,
      preview: typeof t.preview === 'string' ? t.preview.slice(0, 60) : t.preview,
      error: r.error?.message
    }))
  }
  clearTimeout(timer)
  o.close()
  process.exit(0)
})()
