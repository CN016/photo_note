import { closeMenu, menuState } from './context-menu/menu'
import type { Router } from 'vue-router'
import { ElMessage } from 'element-plus'
import { isAndroid, nativeShell, platformAdapter, minimizeApp, subscribeNativeBack, subscribeNativeNotificationOpen, supportsNotificationMonitor, type ExportResult } from '../../../packages/platform-adapters'
import { i18n } from './i18n'
import { fileExportFeedbackKey } from './fileExportFeedback'

let exporting = false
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

/** 导出状态覆盖整个系统面板生命周期，避免重复点击同时持有多份大文件。 */
export async function exportFile(blob: Blob, filename: string, options: FileExportOptions = {}): Promise<ExportResult> {
  const t = i18n.global.t
  if (exporting) { ElMessage.info(t('common.fileExport.busy')); return 'cancelled' }
  exporting = true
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
    const key = fileExportFeedbackKey(message)
    // 只有文件过大和权限拒绝可以明确归因并指导用户；未知竞态不能误报保存失败。
    if (key && !options.suppressFailureMessage) ElMessage.error(t(key))
    throw new FileExportError(message)
  } finally { exporting = false }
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
  const syncTheme = () => { void nativeShell.setTheme({ dark: document.documentElement.dataset.theme === 'dark' }).catch(() => {}) }
  syncTheme()
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  subscribeNativeBack(() => {
    if (closeTopOverlay()) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active.matches('input, textarea, [contenteditable="true"]')) { active.blur(); return }
    if (['/workbench', '/inspirations', '/login', '/maintenance'].includes(router.currentRoute.value.path)) { void minimizeApp(); return }
    if (router.options.history.state.back) router.back()
    else void router.replace('/workbench')
  })
}
