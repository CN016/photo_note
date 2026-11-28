import { describe, expect, it } from 'vitest'
import { fileExportFeedbackKey, imageSaveFailureReasonKey } from './fileExportFeedback'

describe('文件导出错误提示', () => {
  it('只提示用户可操作的明确错误', () => {
    expect(fileExportFeedbackKey('export_too_large')).toBe('common.fileExport.tooLarge')
    expect(fileExportFeedbackKey('album_permission_denied')).toBe('common.fileExport.albumPermissionDenied')
  })

  it('忙碌、读取竞态和未知平台异常不显示通用失败弹窗', () => {
    expect(fileExportFeedbackKey('export_busy')).toBeNull()
    expect(fileExportFeedbackKey('export_read_failed')).toBeNull()
    expect(fileExportFeedbackKey('export_failed')).toBeNull()
    expect(fileExportFeedbackKey('native_timeout')).toBeNull()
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
