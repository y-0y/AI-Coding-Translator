import type { Agent } from '../../shared/types'
import antigravity from '../../../resources/provider-icons/google-antigravity.svg?inline'
import claude from '../../../resources/provider-icons/claude-code.svg?inline'
import codex from '../../../resources/provider-icons/codex.svg?inline'
import pi from '../../../resources/provider-icons/pi.svg?inline'

export const PROVIDER_ICONS: Record<Agent, string> = { codex, claude, antigravity, pi }
