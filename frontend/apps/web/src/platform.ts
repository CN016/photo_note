import { closeMenu, menuState } from './context-menu/menu'
import type { Router } from 'vue-router'
import { ElMessage } from 'element-plus'
import { isAndroid, nativeShell, platformAdapter, minimizeApp, subscribeNativeBack, subscribeNativeNotificationOpen, supportsNotificationMonitor, type ExportResult } from '../../../packages/platform-adapters'
import { i18n } from './i18n'
import { fileExportFeedbackKey } from './fileExportFeedback'

/** 导出任务串行执行；后一次点击排队等待前一次结束，不再用“请先完成当前导出”拒绝。 */
let exportQueue: Promise<void> = Promise.resolve()
/** 标记已向用户反馈的导出错误，业务页只补充自己的加载错误，避免双重提示。 */
export class FileExportError extends Error {
  constructor(public readonly platformReason: string) {
    super('export_failed')
    this.name = 'FileExportError'
  }
}
export interface FileExportOptions {
  /** 业务页可提供更明确的成功文案；未提供时沿用平台默认提示。 */
  successMessage?: string
  /** 批量保存由业务层统一汇总结果，避免每个文件重复弹成功提示。 */
  suppressSuccessMessage?: boolean
  /** 批量保存由业务层汇总失败原因，避免每个文件重复弹错误提示。 */
  suppressFailureMessage?: boolean
  /** Android 图片交给 Activity 后立即返回，最终结果由原生 Toast 通知。 */
  androidImageHandoff?: boolean
}

interface NativeDetailSafeArea { top: number | null; supported: boolean }
let nativeDetailSafeArea: Promise<NativeDetailSafeArea> | undefined
let detailLayoutSequence = 0

/** 读取当前主题下页面顶部主色；原生状态栏只接受 #rrggbb 纯色。 */
function currentHeaderColor(): string | undefined {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--app-header-color').trim()
  return /^#[0-9a-f]{6}$/i.test(color) ? color : undefined
}

/** 原生状态栏高度只接受有限非负数，避免异常响应把顶部按钮推出屏幕。 */
function normalizedNativeTopInset(value: unknown): number | null {
  const inset = Number(value)
  return Number.isFinite(inset) && inset >= 0 ? Math.min(200, Math.round(inset)) : null
}

function applyNativeDetailSafeArea(top: number | null): void {
  if (top === null) document.documentElement.style.removeProperty('--native-detail-safe-top')
  else document.documentElement.style.setProperty('--native-detail-safe-top', `${top}px`)
}

/** 一次查询复用结果；旧 APK 没有新桥接时记录不支持，不能反复请求或误判为安全区为 0。 */
function loadNativeDetailSafeArea(): Promise<NativeDetailSafeArea> {
  if (!isAndroid()) return Promise.resolve({ top: null, supported: false })
  if (!nativeDetailSafeArea) {
    nativeDetailSafeArea = nativeShell.getSafeAreaInsets()
      .then(result => ({ top: normalizedNativeTopInset(result?.topInset), supported: true }))
      .catch(error => {
        // 临时失败允许下次进入详情重试；明确不支持则保留降级状态。
        if (!(error instanceof Error && error.message === 'unsupported_method')) nativeDetailSafeArea = undefined
        return { top: null, supported: false }
      })
  }
  return nativeDetailSafeArea
}

async function ensureNativeDetailSafeArea(): Promise<NativeDetailSafeArea> {
  const area = await loadNativeDetailSafeArea()
  applyNativeDetailSafeArea(area.supported ? area.top : null)
  return area
}

/**
 * 安卓灵感图只读详情把 Web 顶部延伸到状态栏后方；页面用原生高度继续让顶部按钮避开系统栏。
 * 请求按序号落盘，快速进入/退出或切到编辑态时只保留最后一次的结果，旧 APK 保持原布局。
 */
export async function syncNativeDetailLayout(immersive: boolean): Promise<void> {
  if (!isAndroid()) return
  const sequence = ++detailLayoutSequence
  if (immersive) {
    const area = await ensureNativeDetailSafeArea()
    if (sequence !== detailLayoutSequence || !area.supported) return
  }
  try {
    const result = await nativeShell.setDetailImmersive({ enabled: immersive })
    if (sequence !== detailLayoutSequence) return
    if (immersive) applyNativeDetailSafeArea(normalizedNativeTopInset(result?.topInset))
    else applyNativeDetailSafeArea(null)
  } catch {
    if (sequence === detailLayoutSequence && !immersive) applyNativeDetailSafeArea(null)
  }
}

/** 导出任务串行排队，覆盖整个系统保存生命周期，避免并发持有多份大文件。 */
export async function exportFile(blob: Blob, filename: string, options: FileExportOptions = {}): Promise<ExportResult> {
  const t = i18n.global.t
  const previous = exportQueue
  let release!: () => void
  exportQueue = new Promise<void>(resolve => { release = resolve })
  try {
    await previous
    try {
      const result = await platformAdapter.exportFile(blob, filename, {
        title: t('common.fileExport.title'), save: t('common.fileExport.save'),
        share: t('common.fileExport.share'), cancel: t('common.fileExport.cancel'),
      }, { androidImageHandoff: options.androidImageHandoff })
      if (result === 'saved' && !options.suppressSuccessMessage && (options.successMessage || isAndroid())) {
        ElMessage.success(options.successMessage
          || t(blob.type.toLowerCase().startsWith('image/') ? 'common.fileExport.savedToAlbum' : 'common.fileExport.saved'))
      }
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      // 任何导出失败都必须给出原因提示；调用方通过 suppressFailureMessage 自行汇总时除外。
      if (!options.suppressFailureMessage) ElMessage.error(t(fileExportFeedbackKey(message)))
      throw new FileExportError(message)
    }
  } finally { release() }
}

/** 返回键先关闭最上层可关闭浮层，再走路由守卫；首页回到系统而不销毁登录态。 */
export function closeTopOverlay(): boolean {
  if (menuState.value) { closeMenu(true); return true }
  const overlays = [...document.querySelectorAll<HTMLElement>('.el-overlay, .el-image-viewer__wrapper, [data-native-overlay]')]
    .filter(node => node.getClientRects().length > 0)
  const top = overlays.sort((a, b) => Number(getComputedStyle(a).zIndex) - Number(getComputedStyle(b).zIndex)).at(-1)
  if (!top) return false
  const close = top.querySelector<HTMLElement>('.el-message-box__headerbtn, .el-dialog__headerbtn, .el-drawer__close-btn, .el-image-viewer__close, .preview-heading button, [data-native-overlay-close]')
  if (close && getComputedStyle(close).display !== 'none') close.click()
  else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
  return true
}

/** 平台壳只接管系统能力，权限和业务数据仍由共享 Web 与后端决定。 */
export function initializePlatform(router: Router): void {
  if (!isAndroid()) return
  document.documentElement.classList.add('platform-android')
  const openMessages = () => {
    void supportsNotificationMonitor().then(async supported => {
      if (supported && (await nativeShell.consumeNotificationOpen()).open) await router.push('/messages')
    }).catch(() => {})
  }
  subscribeNativeNotificationOpen(openMessages)
  void router.isReady().then(openMessages)
  const syncTheme = () => {
    const dark = document.documentElement.dataset.theme === 'dark'
    const statusBarColor = currentHeaderColor()
    // 旧 APK 只读取 dark 并忽略额外字段；新 APK 用头部主色替换写死的状态栏颜色。
    void nativeShell.setTheme(statusBarColor ? { dark, statusBarColor } : { dark }).catch(() => {})
  }
  syncTheme()
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] })
  // 详情进入前先取得系统栏高度，顶部按钮能随图片上移同步调整，不等待首次拖动或切换。
  void ensureNativeDetailSafeArea()
  subscribeNativeBack(() => {
    if (closeTopOverlay()) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active.matches('input, textarea, [contenteditable="true"]')) { active.blur(); return }
    if (['/inspirations', '/login', '/maintenance'].includes(router.currentRoute.value.path)) { void minimizeApp(); return }
    if (router.options.history.state.back) router.back()
    else void router.replace('/inspirations')
  })
}
