// Localhost receiver for Claude Code `http` hooks (docs/SPIKE_REPORT.md §1).
// Invariant I1: every request gets an immediate empty 204, so the CLI never waits on us
// and never receives a decision. Data received here is display-only.
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export const MAX_BODY_BYTES = 1024 * 1024

export interface HookServer {
  port: number
  urlFor(token: string): string
  close(): Promise<void>
}

export function startHookServer(onPayload: (token: string, payload: unknown) => void): Promise<HookServer> {
  const server = http.createServer((req, res) => {
    const token = /^\/h\/([A-Za-z0-9_-]{16,128})$/.exec(req.url ?? '')?.[1]
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(c)
    })
    req.on('end', () => {
      res.writeHead(204).end()
      if (req.method !== 'POST' || !token || tooLarge) return
      let payload: unknown
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return
      }
      setImmediate(() => onPayload(token, payload))
    })
    req.on('error', () => res.destroy())
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        urlFor: (token) => `http://127.0.0.1:${port}/h/${token}`,
        close: () => new Promise((r) => server.close(() => r()))
      })
    })
  })
}
