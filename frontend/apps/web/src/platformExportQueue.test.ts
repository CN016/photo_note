import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  exportFile: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}))

vi.mock('../../../packages/platform-adapters', () => ({
  platformAdapter: { exportFile: mocks.exportFile },
  isAndroid: () => false,
  nativeShell: {},
  minimizeApp: vi.fn(),
  subscribeNativeBack: vi.fn(),
  subscribeNativeNotificationOpen: vi.fn(),
  supportsNotificationMonitor: vi.fn(),
}))
vi.mock('element-plus', () => ({ ElMessage: { error: mocks.error, success: mocks.success, info: mocks.info } }))
vi.mock('./i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))

import { exportFile } from './platform'

describe('文件导出串行队列', () => {
  beforeEach(() => {
    mocks.exportFile.mockReset()
    mocks.error.mockReset()
    mocks.success.mockReset()
    mocks.info.mockReset()
  })

  it('后一次导出等待前一次结束而不返回 busy', async () => {
    let resolveFirst: ((value: string) => void) | undefined
    mocks.exportFile
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve }))
      .mockResolvedValueOnce('saved')
    const first = exportFile(new Blob(['a'], { type: 'image/jpeg' }), 'a.jpg', { suppressSuccessMessage: true })
    const second = exportFile(new Blob(['b'], { type: 'image/jpeg' }), 'b.jpg', { suppressSuccessMessage: true })
    // 队列在 await 上一个任务后才启动平台保存，等待一个微任务再断言。
    await vi.waitFor(() => expect(mocks.exportFile).toHaveBeenCalledTimes(1))
    resolveFirst!('saved')
    await expect(first).resolves.toBe('saved')
    await expect(second).resolves.toBe('saved')
    expect(mocks.exportFile).toHaveBeenCalledTimes(2)
    expect(mocks.info).not.toHaveBeenCalled()
  })

  it('导出超时等所有失败都会显示原因而不是静默结束', async () => {
    mocks.exportFile.mockRejectedValueOnce(new Error('native_timeout'))
    await expect(exportFile(new Blob(['x'], { type: 'image/jpeg' }), 'x.jpg')).rejects.toThrow('export_failed')
    expect(mocks.error).toHaveBeenCalledWith('common.fileExport.timedOut')
  })

  it('项目资源菜单下载经过统一导出入口，读取失败也有提示', () => {
    const source = readFileSync(new URL('./projects/resourceContextMenu.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('platformAdapter.exportFile')
    expect(source).toContain("import { exportFile } from '../platform'")
    expect(source).toContain('androidImageHandoff: options.image()')
    expect(source).toContain("ElMessage.error(i18n.global.t('common.fileExport.failed'))")
  })
})
