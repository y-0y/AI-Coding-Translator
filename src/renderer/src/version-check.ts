import { API_VERSION } from '../../shared/api-version'

/** Returns a user-facing message when the window's code and the app's background code differ. */
export function versionMismatch(preloadVersion: unknown, mainVersion: unknown): string | null {
  if (preloadVersion === API_VERSION && mainVersion === API_VERSION) return null
  return '界面已更新，但应用后台仍是旧版本，部分按钮会失效。请关闭此窗口，并在运行 npm run dev 的终端中按 Ctrl+C 后重新运行 npm run dev。'
}
