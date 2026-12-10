// Keeps names saved locally by earlier versions visible. The viewer never writes names.
import type { Agent } from '../../shared/types'

const KEY = 'act.sessionNames'

function load(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, string>) : {}
  } catch {
    return {}
  }
}

const localNames = load()

export function localName(agent: Agent, id: string | undefined): string | undefined {
  return id ? localNames[`${agent}:${id}`] : undefined
}
