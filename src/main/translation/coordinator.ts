// Decides which timeline items get T1/T2 translation and overlays results onto them.
// A translation is bound to the exact source text it was made from (I5): if the text changed,
// the old translation is never shown for the new text.
import type { TimelineItem, TranslationView } from '../../shared/types'
import { isMostlyChinese } from './protector'
import type { Outcome, Translator } from './translator'

const TRANSLATABLE_KINDS = new Set(['message', 'final'])

/** A user question (real Codex turn, not a divider): shown as Chinese above the English Codex received. */
const isUserPrompt = (item: TimelineItem): boolean => item.event.kind === 'turn' && !!item.event.upstreamId

interface Overlay {
  source: string
  view: TranslationView
}

export class TranslationCoordinator {
  private overlays = new Map<string, Overlay>()
  private running = new Set<string>()
  /** History items the user asked to translate. */
  private requested = new Set<string>()
  private translator?: Translator
  private revision = 0
  private disabledReason = '未启用翻译（点击右上角“设置”）'

  constructor(private readonly onTranslated: (sessionId: string, eventId: string) => void) {}

  /** Swap translator (settings changed). Old results and in-flight work are discarded. */
  configure(translator: Translator | undefined, disabledReason?: string): void {
    this.translator?.clear()
    this.translator = translator
    if (disabledReason) this.disabledReason = disabledReason
    this.revision++
    this.overlays.clear()
    this.running.clear()
  }

  clearCache(): void {
    this.translator?.clear()
    this.revision++
    this.overlays.clear()
    this.running.clear()
  }

  /** Drop translations of a closed session (event ids are "<sessionId>:<seq>"). */
  forgetSession(sessionId: string): void {
    const prefix = `${sessionId}:`
    for (const id of [...this.overlays.keys()]) if (id.startsWith(prefix)) this.overlays.delete(id)
    for (const key of [...this.running]) if (key.startsWith(prefix)) this.running.delete(key)
    for (const id of [...this.requested]) if (id.startsWith(prefix)) this.requested.delete(id)
  }

  /** The user asked for this item: translate a history item, or retry a failed one (next decorate()). */
  request(eventId: string): void {
    this.requested.add(eventId)
    if (this.overlays.get(eventId)?.view.status === 'failed') this.overlays.delete(eventId)
  }

  decorate(items: TimelineItem[]): TimelineItem[] {
    return items.map((item) => this.decorateOne(item))
  }

  private decorateOne(item: TimelineItem): TimelineItem {
    const e = item.event
    const description = e.technical?.description
    if (description && !TRANSLATABLE_KINDS.has(e.kind) && e.kind !== 'turn') return this.decorateDescription(item, description)
    const source = e.originalText
    const prompt = isUserPrompt(item)
    if ((!TRANSLATABLE_KINDS.has(e.kind) && !prompt) || !source.trim()) return item
    // Sent from the composer: the Chinese the user typed is already known.
    if (prompt && item.userSource) return item
    const overlay = this.overlays.get(e.id)
    if (overlay && overlay.source === source) return { ...item, translation: overlay.view }
    // Agent messages stream in; a user question is complete as soon as it is known.
    if (!prompt && !e.finalized) return { ...item, translation: { status: 'queued', reason: '消息完成后翻译' } }
    if (isMostlyChinese(source)) return { ...item, translation: { status: 'not-needed', reason: '原文已是中文' } }
    if (!this.translator) return { ...item, translation: { status: 'skipped', reason: this.disabledReason } }
    // Opening an old session does not translate all of it: history is translated when the user asks
    // (questions are short and always translated, so old turns stay easy to scan).
    if (e.history && !prompt && !this.requested.has(e.id)) return { ...item, translation: { status: 'on-demand', reason: '连接前的历史消息：点击“翻译”按需翻译' } }
    this.start(e.sessionId, e.id, e.id, source, this.translator)
    return { ...item, translation: { status: 'translating' } }
  }

  /** A step's short description is its one-line label: short, so translated like a question (also in history). */
  private decorateDescription(item: TimelineItem, description: string): TimelineItem {
    const key = `${item.event.id}#description`
    const overlay = this.overlays.get(key)
    if (overlay && overlay.source === description) {
      const zh = overlay.view.status === 'success' ? (overlay.view.segments ?? []).map((s) => s.v).join('') : undefined
      return zh ? { ...item, descriptionZh: zh } : item
    }
    // History: only once the line is on screen (the timeline asks via request()), so opening a long
    // session does not translate hundreds of step labels nobody reads.
    if (item.event.history && !this.requested.has(item.event.id)) return item
    if (this.translator && !isMostlyChinese(description)) this.start(item.event.sessionId, key, item.event.id, description, this.translator)
    return item
  }

  /** `overlayKey` stores the result (prefixed by the event id); `eventId` is the item re-emitted when it arrives. */
  private start(sessionId: string, overlayKey: string, eventId: string, source: string, translator: Translator): void {
    const key = `${overlayKey}\u0000${source}`
    if (this.running.has(key)) return
    this.running.add(key)
    const revision = this.revision
    void translator.translate(source).then((outcome) => {
      // Settings changed, or the session was closed (forgetSession removed the key): discard.
      if (revision !== this.revision || !this.running.delete(key)) return
      this.overlays.set(overlayKey, { source, view: viewFor(outcome) })
      this.onTranslated(sessionId, eventId)
    })
  }
}

function viewFor(o: Outcome): TranslationView {
  switch (o.kind) {
    case 'translated':
      return { tier: o.cacheHit ? 'T1' : 'T2', status: 'success', segments: [{ t: 'text', v: o.text }] }
    case 'not-needed':
      return { status: 'not-needed', reason: '没有需要翻译的自然语言' }
    case 'blocked':
      return { status: 'skipped', reason: o.reason }
    case 'failed':
      return { status: 'failed', reason: o.reason }
  }
}
