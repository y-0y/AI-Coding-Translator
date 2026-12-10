// Non-secret settings in a versioned JSON file; the API key encrypted separately (Electron safeStorage).
// If encryption is unavailable the key is kept in memory for this run only — never written in plain text.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { TranslationSettingsInput, TranslationSettingsView } from '../../shared/types'

/** IPC entry validation (done once here; the rest of the code uses the typed result). */
export function validateSettingsInput(raw: unknown, isAllowedBaseUrl: (u: string) => boolean): TranslationSettingsInput | string {
  if (!raw || typeof raw !== 'object') return '设置格式无效'
  const r = raw as Record<string, unknown>
  if (typeof r.enabled !== 'boolean') return '设置格式无效'
  if (typeof r.baseUrl !== 'string' || r.baseUrl.length > 500) return '服务地址无效'
  if (typeof r.model !== 'string' || r.model.length > 200) return '模型名无效'
  if (r.apiKey !== undefined && (typeof r.apiKey !== 'string' || r.apiKey.length > 1000 || /\s/.test(r.apiKey))) return 'API Key 格式无效'
  const baseUrl = r.baseUrl.trim()
  const model = r.model.trim()
  if (baseUrl && !isAllowedBaseUrl(baseUrl)) return '服务地址必须是 https://，或本机服务 http://localhost / http://127.0.0.1'
  if (r.enabled && (!baseUrl || !model)) return '启用翻译需要填写服务地址和模型名'
  return { enabled: r.enabled, baseUrl, model, apiKey: r.apiKey as string | undefined }
}

export interface KeyCrypto {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

interface StoredSettings {
  schemaVersion: 1
  translation: { enabled: boolean; baseUrl: string; model: string }
}

const DEFAULTS: StoredSettings = { schemaVersion: 1, translation: { enabled: false, baseUrl: '', model: '' } }

export class SettingsStore {
  private settings: StoredSettings = structuredClone(DEFAULTS)
  private key?: string

  constructor(
    private readonly dir: string,
    private readonly crypto: KeyCrypto
  ) {}

  private get settingsFile(): string {
    return path.join(this.dir, 'settings.json')
  }

  private get keyFile(): string {
    return path.join(this.dir, 'translation-key.bin')
  }

  async load(): Promise<void> {
    const raw = await fs.readFile(this.settingsFile, 'utf8').catch(() => null)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSettings>
      if (parsed.schemaVersion === 1 && parsed.translation) this.settings = { schemaVersion: 1, translation: { ...DEFAULTS.translation, ...parsed.translation } }
    }
    const enc = await fs.readFile(this.keyFile).catch(() => null)
    if (enc && this.crypto.available()) this.key = this.crypto.decrypt(enc)
  }

  view(): TranslationSettingsView {
    const t = this.settings.translation
    return {
      enabled: t.enabled,
      baseUrl: t.baseUrl,
      model: t.model,
      hasKey: !!this.key,
      keyStorage: this.crypto.available() ? 'encrypted' : 'memory'
    }
  }

  apiKey(): string | undefined {
    return this.key
  }

  /** Input is validated at the IPC entry. `apiKey`: undefined = keep, '' = remove, otherwise replace. */
  async save(input: TranslationSettingsInput): Promise<void> {
    this.settings.translation = { enabled: input.enabled, baseUrl: input.baseUrl, model: input.model }
    await fs.mkdir(this.dir, { recursive: true })
    await fs.writeFile(this.settingsFile, JSON.stringify(this.settings, null, 2), 'utf8')
    if (input.apiKey === undefined) return
    this.key = input.apiKey || undefined
    if (!this.key) {
      await fs.rm(this.keyFile, { force: true })
      return
    }
    if (this.crypto.available()) await fs.writeFile(this.keyFile, this.crypto.encrypt(this.key))
  }
}
