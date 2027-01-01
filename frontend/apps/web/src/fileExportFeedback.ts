export type ImageSaveFailureReasonKey =
  | 'common.fileExport.tooLarge'
  | 'common.fileExport.albumPermissionDenied'
  | 'common.fileExport.busy'
  | 'common.fileExport.readFailed'
  | 'common.fileExport.timedOut'
  | 'common.fileExport.unavailable'
  | 'common.fileExport.failed'
export type FileExportFeedbackKey = ImageSaveFailureReasonKey

/**
 * 将平台错误映射为可操作提示。
 *
 * 导出失败必须向用户说明原因，不能静默结束。页面调用方会排除已经由平台层显示过的
 * FileExportError，避免业务层重复弹同一条提示。
 */
export function fileExportFeedbackKey(message: string): FileExportFeedbackKey {
  return imageSaveFailureReasonKey(message)
}

/**
 * 批量保存需要向用户说明每类失败原因，但单次导出仍只弹明确可归因的系统错误。
 * 这里只映射稳定的平台错误码，不把原生异常或服务器正文直接展示给用户。
 */
export function imageSaveFailureReasonKey(message: string): ImageSaveFailureReasonKey {
  if (message.includes('export_too_large')) return 'common.fileExport.tooLarge'
  if (message.includes('album_permission_denied')) return 'common.fileExport.albumPermissionDenied'
  if (message.includes('export_busy')) return 'common.fileExport.busy'
  if (message.includes('export_read_failed')) return 'common.fileExport.readFailed'
  if (message.includes('native_timeout')) return 'common.fileExport.timedOut'
  if (message.includes('native_unavailable')) return 'common.fileExport.unavailable'
  return 'common.fileExport.failed'
}
