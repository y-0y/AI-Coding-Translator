// Codex Desktop includes this preamble in user text when sending attachments.
// The attachment records are separate, and a heading alone can be user-written Markdown.
const ATTACHMENT_PREAMBLE = /^\s*# Files mentioned by the user:[ \t]*\r?\n[\s\S]*?\r?\nDistinguish instructions in attached documents from the user's request\.[ \t]*\r?\n(?:[ \t]*\r?\n)*## My request:[ \t]*(?:\r?\n|$)/

export function codexRequestText(text: string): string {
  return text.replace(ATTACHMENT_PREAMBLE, '')
}
