import { expect, it } from 'vitest'
import { createServer } from 'vite'
import type { AddressInfo } from 'node:net'
import config from '../../electron.vite.config.mjs'

it('serves the development renderer over IPv4 loopback', async () => {
  const server = await createServer({
    ...config.renderer,
    configFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { ...config.renderer?.server, port: 0 }
  })
  try {
    await server.listen()
    const address = server.httpServer!.address() as AddressInfo
    expect(address.address).toBe('127.0.0.1')
    const response = await fetch(`http://127.0.0.1:${address.port}`)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('/src/main.ts')
    expect(html).toContain('ws://127.0.0.1:*')
  } finally {
    await server.close()
  }
})
