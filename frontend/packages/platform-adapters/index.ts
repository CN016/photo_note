export { isWindowsPC, windowsOriginals } from './windows'
export type { OriginalCandidate, OriginalScan, CopyOutcome } from './windows'

/** 原生只保存通知专属令牌；结构与后端token pair兼容，不接收密码或Web刷新凭据。 */
interface NotificationSessionTokens { access_token: string; refresh_token: string; session_id: string; session_version: number; orgid: number; expires_in: number }

/** 系统文件面板的文案由共享界面按当前语言传入，适配层不持有业务文案。 */
export interface ExportLabels { title: string; save: string; share: string; cancel: string }
export type ExportResult = 'saved' | 'shared' | 'cancelled' | 'accepted'
export interface PlatformExportOptions {
  /** Android 图片交给 Activity 后立即返回；最终相册结果由原生 Toast 通知。 */
  androidImageHandoff?: boolean
}
export interface PlatformAdapter {
  exportFile(blob: Blob, filename: string, labels: ExportLabels, options?: PlatformExportOptions): Promise<ExportResult>
}
interface NativeShell {
  exportFile(options: ExportLabels & { data: string; filename: string; mime: string }): Promise<{ status: ExportResult }>
  exportImageToAlbum(options: ExportLabels & { data: string; filename: string; mime: string }): Promise<{ status: ExportResult }>
  setTheme(options: { dark: boolean }): Promise<void>
  startNotificationMonitor(options: { identity: string; tokens: NotificationSessionTokens }): Promise<void>
  stopNotificationMonitor(options: { identity: string }): Promise<void>

  consumeNotificationOpen(): Promise<{ open: boolean }>
}
interface BrowserRuntime {
  id: string
  sendNativeMessage(app: string, message: { method: string; options: unknown }): Promise<unknown>
  connectNative(app: string): { onMessage: { addListener(callback: (message: { type?: string }) => void): void } }
}
/** APK固定扩展及其受来源校验的本机页面暴露此API；普通网页沿用Web能力。 */
function runtime(): BrowserRuntime | undefined {
  return (globalThis as typeof globalThis & { browser?: { runtime?: BrowserRuntime } }).browser?.runtime
}
export const isAndroid = () => runtime()?.id === 'photo-nini@imcn016.love'
function invoke<T>(method: string, options: unknown, timeoutMs = 0): Promise<T> {
  const bridge = runtime()
  if (!isAndroid() || !bridge) return Promise.reject(new Error('native_unavailable'))
  const response = bridge.sendNativeMessage('photo_nini', { method, options }) as Promise<T>
  if (!timeoutMs) return response
  // 认证不能沿用文件导出的五分钟等待。超时只结束本页等待，不撤销原生已轮换的凭据。
  let timer: ReturnType<typeof setTimeout>
  const deadline = new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('native_timeout')), timeoutMs) })
  return Promise.race([response, deadline]).finally(() => clearTimeout(timer))
}
export const nativeShell: NativeShell = {
  exportFile: options => invoke('exportFile', options),
  exportImageToAlbum: options => invoke('exportImageToAlbum', options),
  setTheme: options => invoke('setTheme', options),
  startNotificationMonitor: options => invoke('startNotificationMonitor', options),
  stopNotificationMonitor: options => invoke('stopNotificationMonitor', options),
  consumeNotificationOpen: () => invoke('consumeNotificationOpen', {}),
}
let notificationSupport: Promise<boolean> | undefined
/** 老APK没有新桥接时继续沿用HTTP刷新和站内提示，热更新不会使旧壳无法登录。 */
export function supportsNotificationMonitor(): Promise<boolean> {
  if (!isAndroid()) return Promise.resolve(false)
  return notificationSupport ??= invoke('independentNotificationSessions', {}, 3_000).then(() => true, error => {
    // 探测超时并不代表旧壳。此时禁止走HTTP消费可能已被后台轮换的旧刷新令牌，允许下次重新探测。
    if (error instanceof Error && ['native_timeout', 'native_busy'].includes(error.message)) { notificationSupport = undefined; throw error }
    return false
  })
}
/** 点击系统通知只触发受保护的消息中心路由，不接收原生传入的任意URL。 */
export function subscribeNativeNotificationOpen(callback: () => void): void {
  runtime()?.connectNative('photo_nini').onMessage.addListener(message => { if (message.type === 'notificationOpen') callback() })
}
export const minimizeApp = () => invoke<void>('minimizeApp', {})
/** 只在 Web 首帧已提交后通知原生隐藏启动页，避免端口早连造成空白窗口。 */
export function notifyNativePageReady(): void {
  if (!isAndroid()) return
  window.postMessage({ channel: 'photo-nini-native-event', type: 'pageReady' }, location.origin)
}
/** 长连接只传系统返回事件，业务载荷用带明确响应的一次性消息。 */
export function subscribeNativeBack(callback: () => void): void {
  const port = runtime()?.connectNative('photo_nini')
  port?.onMessage.addListener(message => { if (message.type === 'back') callback() })
}
/** 原生桥会暂存 Base64；限制单次大小，避免大图导出产生不可控的内存峰值。 */
export const MAX_NATIVE_EXPORT_BYTES = 32 * 1024 * 1024

/** 使用 FileReader 避免展开整个字节数组；读取失败必须传回业务界面。 */
function encodeBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('export_read_failed'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(blob)
  })
}

/** 普通浏览器沿用下载语义；Android 图片直存相册，其他文件由系统保存或分享完成导出。 */
export const platformAdapter: PlatformAdapter = {
  async exportFile(blob, filename, labels, options = {}) {
    if (isAndroid()) {
      if (blob.size > MAX_NATIVE_EXPORT_BYTES) throw new Error('export_too_large')
      const payload = { ...labels, filename, mime: blob.type.split(';')[0] || 'application/octet-stream', data: await encodeBlob(blob) }
      if (options.androidImageHandoff && payload.mime.startsWith('image/')) {
        // 图片已经交给 Activity 后 Web 不再等待任何原生响应；最终结果只由 Activity Toast 通知。
        void nativeShell.exportImageToAlbum(payload).catch(() => {})
        return 'accepted'
      }
      const { status } = await nativeShell.exportFile(payload)
      return status
    }
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return 'saved'
  },
}

/** 剪贴板能力通过平台入口检查；当前壳复用安全上下文 Web API，不申请原生额外权限。 */
export const clipboardAdapter = {
  canWriteText: () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function',
  canWriteImage: () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined' && typeof createImageBitmap === 'function',
  canRead: () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function',
  canReadItems: () => typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function',
  writeText: (text: string) => navigator.clipboard.writeText(text),
  readText: () => navigator.clipboard.readText(),
  readItems: () => navigator.clipboard.read(),
  writeImage: (png: Promise<Blob>) => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]),
}
