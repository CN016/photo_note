import { describe, expect, it } from 'vitest'
import { fileExportFeedbackKey, imageSaveFailureReasonKey } from './fileExportFeedback'

describe('文件导出错误提示', () => {
  it('文件过大和权限拒绝映射为明确操作提示', () => {
    expect(fileExportFeedbackKey('export_too_large')).toBe('common.fileExport.tooLarge')
    expect(fileExportFeedbackKey('album_permission_denied')).toBe('common.fileExport.albumPermissionDenied')
  })

  it('忙碌、读取失败、超时、不可用和未知异常都必须显示原因', () => {
    expect(fileExportFeedbackKey('export_busy')).toBe('common.fileExport.busy')
    expect(fileExportFeedbackKey('export_read_failed')).toBe('common.fileExport.readFailed')
    expect(fileExportFeedbackKey('export_failed')).toBe('common.fileExport.failed')
    expect(fileExportFeedbackKey('native_timeout')).toBe('common.fileExport.timedOut')
    expect(fileExportFeedbackKey('native_unavailable')).toBe('common.fileExport.unavailable')
    expect(fileExportFeedbackKey('unexpected_native_error')).toBe('common.fileExport.failed')
  })

  it('批量保存使用稳定错误码显示具体失败原因', () => {
    expect(imageSaveFailureReasonKey('export_too_large')).toBe('common.fileExport.tooLarge')
    expect(imageSaveFailureReasonKey('album_permission_denied')).toBe('common.fileExport.albumPermissionDenied')
    expect(imageSaveFailureReasonKey('export_busy')).toBe('common.fileExport.busy')
    expect(imageSaveFailureReasonKey('export_read_failed')).toBe('common.fileExport.readFailed')
    expect(imageSaveFailureReasonKey('native_timeout')).toBe('common.fileExport.timedOut')
    expect(imageSaveFailureReasonKey('native_unavailable')).toBe('common.fileExport.unavailable')
    expect(imageSaveFailureReasonKey('export_failed')).toBe('common.fileExport.failed')
  })
})
