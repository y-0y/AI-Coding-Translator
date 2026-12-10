// Read-only: account/rateLimits/read (prints only the quota windows, no account identifiers).
const { startObserver } = require('./observer')
const o = startObserver(() => {})
const timer = setTimeout(() => { console.log('TIMEOUT'); o.close(); process.exit(1) }, 20000)
;(async () => {
  await o.request('initialize', { clientInfo: { name: 'act-probe', title: null, version: '0' }, capabilities: { experimentalApi: false, requestAttestation: false } })
  await o.notify('initialized', {})
  const r = await o.request('account/rateLimits/read', {})
  if (r.error) console.log('error', r.error)
  const res = r.result || {}
  const show = (s) => s && { limitId: s.limitId, limitName: s.limitName, primary: s.primary, secondary: s.secondary, reached: s.rateLimitReachedType }
  console.log(JSON.stringify({ ordinaryUsageAllowed: res.ordinaryUsageAllowed, rateLimits: show(res.rateLimits), byLimitId: Object.fromEntries(Object.entries(res.rateLimitsByLimitId || {}).map(([k, v]) => [k, show(v)])), now: Math.floor(Date.now() / 1000) }, null, 2))
  clearTimeout(timer); o.close(); process.exit(0)
})()
