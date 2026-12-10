// Turns a rejected IPC call into a message the user can act on.
export function describeIpcError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  // Renderer was hot-reloaded but the main process still runs older code without this handler.
  if (/No handler registered|is not a function/i.test(msg)) return '应用后台版本过旧，没有这个功能。请关闭此窗口，并在运行 npm run dev 的终端中按 Ctrl+C 后重新运行 npm run dev。'
  return `操作失败：${msg}`
}
