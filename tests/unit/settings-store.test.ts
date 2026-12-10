import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { SettingsStore, validateSettingsInput, type KeyCrypto } from '../../src/main/settings/settings-store'
import { isAllowedBaseUrl } from '../../src/main/translation/provider'

const root = path.join(os.tmpdir(), `act-settings-${process.pid}`)
const fakeCrypto = (available: boolean): KeyCrypto => ({
  available: () => available,
  encrypt: (s) => Buffer.from(`ENC:${Buffer.from(s).toString('base64')}`),
  decrypt: (b) => Buffer.from(b.toString().slice(4), 'base64').toString()
})

describe('SettingsStore', () => {
  afterAll(() => fs.rm(root, { recursive: true, force: true }))

  it('stores the key encrypted, never in the settings JSON, and never returns it in the view', async () => {
    const dir = path.join(root, 'a')
    const s = new SettingsStore(dir, fakeCrypto(true))
    await s.save({ enabled: true, baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk-secret-123' })
    const json = await fs.readFile(path.join(dir, 'settings.json'), 'utf8')
    expect(json).not.toContain('sk-secret-123')
    const keyFile = await fs.readFile(path.join(dir, 'translation-key.bin'), 'utf8')
    expect(keyFile).not.toContain('sk-secret-123')
    expect(JSON.stringify(s.view())).not.toContain('sk-secret-123')
    expect(s.view()).toMatchObject({ hasKey: true, keyStorage: 'encrypted' })

    const reloaded = new SettingsStore(dir, fakeCrypto(true))
    await reloaded.load()
    expect(reloaded.apiKey()).toBe('sk-secret-123')
    expect(reloaded.view()).toMatchObject({ enabled: true, baseUrl: 'https://api.example.com/v1', model: 'm' })
  })

  it('keeps the key on save when apiKey is undefined, removes it on empty string', async () => {
    const dir = path.join(root, 'b')
    const s = new SettingsStore(dir, fakeCrypto(true))
    await s.save({ enabled: false, baseUrl: '', model: '', apiKey: 'k1234567' })
    await s.save({ enabled: false, baseUrl: '', model: '' })
    expect(s.apiKey()).toBe('k1234567')
    await s.save({ enabled: false, baseUrl: '', model: '', apiKey: '' })
    expect(s.apiKey()).toBeUndefined()
    await expect(fs.access(path.join(dir, 'translation-key.bin'))).rejects.toThrow()
  })

  it('without OS encryption keeps the key in memory only — never written in plain text', async () => {
    const dir = path.join(root, 'c')
    const s = new SettingsStore(dir, fakeCrypto(false))
    await s.save({ enabled: true, baseUrl: 'https://x.example/v1', model: 'm', apiKey: 'plain-key-999' })
    expect(s.apiKey()).toBe('plain-key-999')
    expect(s.view().keyStorage).toBe('memory')
    await expect(fs.access(path.join(dir, 'translation-key.bin'))).rejects.toThrow()
  })
})

describe('validateSettingsInput', () => {
  const v = (raw: unknown): unknown => validateSettingsInput(raw, isAllowedBaseUrl)

  it('accepts valid input and trims', () => {
    expect(v({ enabled: true, baseUrl: ' https://api.openai.com/v1 ', model: ' gpt ', apiKey: 'k' })).toEqual({ enabled: true, baseUrl: 'https://api.openai.com/v1', model: 'gpt', apiKey: 'k' })
  })

  it('rejects unsafe or incomplete input', () => {
    expect(typeof v(null)).toBe('string')
    expect(typeof v({ enabled: 'yes', baseUrl: '', model: '' })).toBe('string')
    expect(typeof v({ enabled: true, baseUrl: 'http://remote.example/v1', model: 'm' })).toBe('string')
    expect(typeof v({ enabled: true, baseUrl: '', model: 'm' })).toBe('string')
    expect(typeof v({ enabled: false, baseUrl: '', model: '', apiKey: 'has space' })).toBe('string')
    expect(typeof v({ enabled: false, baseUrl: 'x'.repeat(600), model: '' })).toBe('string')
  })
})
