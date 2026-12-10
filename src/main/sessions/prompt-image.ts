// Loads a picture of a user question that the CLI recorded as a local file (Codex `localImage`).
// Only paths taken from the session's own events are passed here (never from the renderer);
// only image files, at most MAX_BYTES. The data goes to this app's window only.
import fs from 'node:fs/promises'
import path from 'node:path'

const MAX_BYTES = 10 * 1024 * 1024
const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp'
}

/** data: URL of the file, or null (not an image, too large, or no longer there — e.g. a deleted clipboard temp file). */
export async function loadImageFile(file: string): Promise<string | null> {
  const mime = MIME[path.extname(file).toLowerCase()]
  if (!mime) return null
  const st = await fs.stat(file).catch(() => null)
  if (!st?.isFile() || st.size > MAX_BYTES) return null
  const data = await fs.readFile(file).catch(() => null)
  return data ? `data:${mime};base64,${data.toString('base64')}` : null
}
