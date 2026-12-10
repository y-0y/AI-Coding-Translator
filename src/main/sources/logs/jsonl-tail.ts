// Follows a JSONL file that another program appends to (Codex rollouts, Claude transcripts).
// Read-only. Delivers complete lines in batches (one batch per read); an incomplete last line waits
// for the next poll.
import fs from 'node:fs/promises'

const POLL_MS = 400

export class JsonlTail {
  private file?: string
  private offset = 0
  private partial: Buffer = Buffer.alloc(0)
  private timer?: NodeJS.Timeout
  private reading = false

  constructor(private readonly onLines: (lines: string[]) => void) {}

  /**
   * fromStart: deliver the existing content first (history), otherwise only what is appended later.
   * Resolves after the first read, so the history has been delivered when it returns.
   */
  async follow(file: string, fromStart: boolean): Promise<void> {
    if (file === this.file) return
    this.file = file
    this.partial = Buffer.alloc(0)
    this.offset = fromStart ? 0 : ((await fs.stat(file).catch(() => null))?.size ?? 0)
    if (!this.timer) this.timer = setInterval(() => void this.poll(), POLL_MS)
    await this.poll()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.file = undefined
  }

  private async poll(): Promise<void> {
    if (this.reading || !this.file) return
    this.reading = true
    const file = this.file
    try {
      const size = (await fs.stat(file).catch(() => null))?.size ?? 0
      if (size < this.offset) this.offset = 0 // replaced / truncated
      if (size === this.offset) return
      const fh = await fs.open(file, 'r')
      const buf = Buffer.alloc(size - this.offset)
      await fh.read(buf, 0, buf.length, this.offset).finally(() => fh.close())
      if (file !== this.file) return
      this.offset = size
      // Split on bytes: a read may end inside a multi-byte character of the incomplete last line.
      const data = Buffer.concat([this.partial, buf])
      const end = data.lastIndexOf(0x0a)
      this.partial = Buffer.from(data.subarray(end + 1))
      const complete = end < 0 ? [] : data.subarray(0, end).toString('utf8').split('\n').filter((l) => l.trim())
      if (complete.length) this.onLines(complete)
    } finally {
      this.reading = false
    }
  }
}
