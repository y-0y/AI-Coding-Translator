import type { OperationEvent } from '../../../shared/types'

type Field = readonly [number, number | Uint8Array]
type VisibleEvent = Pick<OperationEvent,
  'kind' | 'originalText' | 'executionState' | 'upstreamId' | 'toolName' | 'finalized' |
  'technical' | 'output' | 'outputTruncated'>

export interface StepRow {
  idx: number
  step_type: number
  status: number
  metadata: Uint8Array | null
  step_payload: Uint8Array | null
}

const utf8 = new TextDecoder()
const OUTPUT_LIMIT = 4000

/** Read only the protobuf wire types used by verified Antigravity session databases. */
function* fields(bytes: Uint8Array): Generator<Field> {
  let offset = 0
  const varint = (): number => {
    let value = 0
    for (let shift = 0; offset < bytes.length && shift < 70; shift += 7) {
      const byte = bytes[offset++]
      value += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return value
    }
    return NaN
  }
  while (offset < bytes.length) {
    const tag = varint()
    if (!Number.isSafeInteger(tag) || tag < 8) return
    const number = Math.floor(tag / 8)
    const wire = tag % 8
    if (wire === 0) {
      const value = varint()
      if (!Number.isFinite(value)) return
      yield [number, value]
      continue
    }
    const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : NaN
    const end = offset + length
    if (!Number.isSafeInteger(end) || end > bytes.length) return
    if (wire === 2) yield [number, bytes.subarray(offset, end)]
    offset = end
  }
}

function* blobs(bytes: Uint8Array | null | undefined, field: number): Generator<Uint8Array> {
  if (bytes) for (const [id, value] of fields(bytes)) if (id === field && typeof value !== 'number') yield value
}

const blob = (bytes: Uint8Array | null | undefined, field: number): Uint8Array | undefined => blobs(bytes, field).next().value
const text = (bytes: Uint8Array | null | undefined, field: number): string => utf8.decode(blob(bytes, field)).trim()

/** A planner tool call stores its arguments as JSON. Only display a named, verified field. */
function toolArgument(call: Uint8Array, key: 'CommandLine' | 'Path'): string | undefined {
  const json = blob(call, 3)
  if (!json) return undefined
  try {
    const value: unknown = JSON.parse(utf8.decode(json))?.[key]
    return typeof value === 'string' && value.trim() ? value : undefined
  } catch {
    return undefined
  }
}

const states: Record<number, OperationEvent['executionState']> = {
  1: 'running',
  2: 'running',
  3: 'completed',
  6: 'cancelled',
  7: 'failed'
}

export function visibleSteps(rows: StepRow[]): Array<[string, VisibleEvent]> {
  // Execution metadata pairs the step with its planner call. The generic result's
  // rendered command response is distinct from its structured internal payload.
  const toolSteps = new Map<string, StepRow>()
  for (const row of rows) {
    if (row.step_type === 14 || row.step_type === 15) continue
    const key = text(blob(row.metadata, 4), 1)
    if (key) toolSteps.set(key, row)
  }
  const out: Array<[string, VisibleEvent]> = []
  for (const row of rows) {
    if (row.step_type === 14) {
      const prompt = text(blob(row.step_payload, 19), 2)
      if (prompt && row.status === 3) out.push([`${row.idx}:user`, { kind: 'turn', originalText: prompt, upstreamId: String(row.idx), executionState: 'completed', finalized: true }])
    }
    if (row.step_type !== 15) continue
    const plan = blob(row.step_payload, 20)
    const answer = text(plan, 1)
    const calls = [...blobs(plan, 7)]
    const done = row.status === 3
    if (answer) out.push([`${row.idx}:answer`, { kind: done && calls.length === 0 ? 'final' : 'message', originalText: answer, executionState: states[row.status] ?? 'unknown', finalized: done }])
    for (const [i, call] of calls.entries()) {
      const upstreamId = text(call, 1)
      const toolName = text(call, 2)
      if (!upstreamId || !toolName) continue
      const observed = toolSteps.get(upstreamId)
      const executionState = observed ? states[observed.status] ?? 'unknown' : 'unknown'
      const event: VisibleEvent = {
        kind: 'tool', originalText: toolName, toolName, upstreamId, executionState,
        finalized: executionState !== 'running' && executionState !== 'unknown'
      }
      if (toolName === 'run_command') {
        const command = toolArgument(call, 'CommandLine')
        if (command) {
          event.kind = 'command'
          event.originalText = command
          event.technical = { command }
        }
        if (observed?.step_type === 132) {
          const result = blob(blob(observed.step_payload, 140), 2)
          const output = blob(result, 1)
          if (output?.length) {
            const rendered = utf8.decode(output)
            event.outputTruncated = rendered.length > OUTPUT_LIMIT
            event.output = rendered.slice(0, OUTPUT_LIMIT)
          }
        }
      } else if (toolName === 'read_file') {
        const path = toolArgument(call, 'Path')
        if (path) {
          event.kind = 'file-operation'
          event.originalText = `读取 ${path}`
          event.technical = { path }
        }
      }
      out.push([`${row.idx}:tool:${i}`, event])
    }
  }
  return out
}
