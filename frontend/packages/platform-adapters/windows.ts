/** Windows 只暴露选片所需的四个请求，网页既不读取绝对路径，也不指定任意系统文件。 */
export interface OriginalCandidate { name: string; raw: boolean; bytes: number }
export interface OriginalScan { files: OriginalCandidate[]; unreadable: number }
export interface CopyOutcome { copied: number[]; skipped: number[]; failed: number[]; cancelled: boolean }
type Command = 'scan_originals' | 'copy_originals' | 'copy_progress' | 'stop_copy'
interface Desktop {
  __LIGHTNOTE_PC__?: number
  __TAURI_INTERNALS__?: { invoke<T>(command: Command, args: Record<string, unknown>): Promise<T> }
}

/** 标志只决定 UI 是否展示入口。实际命令权限由宿主按来源、任务 UUID 和扫描会话校验。 */
function desktop() {
  const runtime = globalThis as Desktop
  return runtime.__LIGHTNOTE_PC__ === 1 && typeof runtime.__TAURI_INTERNALS__?.invoke === 'function'
    ? runtime.__TAURI_INTERNALS__ : undefined
}
export const isWindowsPC = () => !!desktop()

function call<T>(command: Command, args: Record<string, unknown>): Promise<T> {
  const host = desktop()
  if (!host) return Promise.reject(new Error('native_unavailable'))
  return host.invoke<T>(command, args)
}

/** 文件下标只在本轮扫描内有效。取消保留已完成项，关闭弹窗时通知宿主丢弃候选。 */
export const windowsOriginals = {
  scan: (id: string, names: string[], english: boolean) => call<OriginalScan>('scan_originals', { id, names, english }),
  copy: (id: string, ids: number[], english: boolean) => call<CopyOutcome>('copy_originals', { id, ids, english }),
  progress: (id: string) => call<number>('copy_progress', { id }),
  stop: (id: string, release: boolean) => call<void>('stop_copy', { id, release }),
}
