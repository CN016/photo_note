import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nativeExport = vi.fn()
import { MAX_NATIVE_EXPORT_BYTES, nativeShell, notifyNativePageReady, platformAdapter } from './index'
const labels = { title: 'Export', save: 'Save', share: 'Share', cancel: 'Cancel' }

describe('平台文件导出边界', () => {
  beforeEach(() => {
    vi.stubGlobal('browser', { runtime: { id: 'photo-nini@imcn016.love', sendNativeMessage: nativeExport } })
  })
  afterEach(() => { vi.unstubAllGlobals(); nativeExport.mockReset(); vi.useRealTimers() })

  it('能力探测超时不误判旧壳，并允许恢复后重新探测', async () => {
    vi.resetModules(); vi.useFakeTimers()
    nativeExport.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue({})
    const { supportsNotificationMonitor } = await import('./index')
    const pending = expect(supportsNotificationMonitor()).rejects.toThrow('native_timeout')
    await vi.advanceTimersByTimeAsync(3_000); await pending
    await expect(supportsNotificationMonitor()).resolves.toBe(true)
  })

  it('超过原生上限的 Blob 在读取前拒绝，避免额外内存分配', async () => {
    const read = vi.fn()
    vi.stubGlobal('FileReader', read)
    await expect(platformAdapter.exportFile({ size: MAX_NATIVE_EXPORT_BYTES + 1 } as Blob, 'large.png', labels)).rejects.toThrow('export_too_large')
    expect(read).not.toHaveBeenCalled()
    expect(nativeExport).not.toHaveBeenCalled()
  })

  it('传递当前语言、文件类型和内容，取消保持为取消状态', async () => {
    vi.stubGlobal('FileReader', class {
      result = 'data:application/json;base64,e30='
      onload?: () => void
      readAsDataURL() { this.onload?.() }
    })
    nativeExport.mockResolvedValue({ status: 'cancelled' })
    expect(await platformAdapter.exportFile(new Blob(['{}'], { type: 'application/json;charset=utf-8' }), 'ledger.json', labels)).toBe('cancelled')
    expect(nativeExport).toHaveBeenCalledWith('photo_nini', { method: 'exportFile', options: { ...labels, filename: 'ledger.json', mime: 'application/json', data: 'e30=' } })
  })

  it('文件读取失败传回界面，不打开原生面板', async () => {
    vi.stubGlobal('FileReader', class { onerror?: () => void; readAsDataURL() { this.onerror?.() } })
    await expect(platformAdapter.exportFile(new Blob(['x']), 'file.txt', labels)).rejects.toThrow('export_read_failed')
    expect(nativeExport).not.toHaveBeenCalled()
  })

  it('Android 图片交接只等待 Activity 接收，不等待相册最终写入', async () => {
    vi.stubGlobal('FileReader', class {
      result = 'data:image/png;base64,eA=='
      onload?: () => void
      readAsDataURL() { this.onload?.() }
    })
    // Activity 永不回包也不会阻塞 Web；返回值必须由交接动作直接产生。
    nativeExport.mockReturnValue(new Promise(() => {}))
    expect(await platformAdapter.exportFile(
      new Blob(['x'], { type: 'image/png' }),
      'photo-export.png',
      labels,
      { androidImageHandoff: true },
    )).toBe('accepted')
    expect(nativeExport).toHaveBeenCalledWith('photo_nini', {
      method: 'exportImageToAlbum',
      options: { ...labels, filename: 'photo-export.png', mime: 'image/png', data: 'eA==' },
    })
  })

  it('Android 首帧完成后只向同源窗口发送就绪事件', () => {
    const postMessage = vi.fn()
    vi.stubGlobal('window', { postMessage })
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:4000' })
    notifyNativePageReady()
    expect(postMessage).toHaveBeenCalledWith(
      { channel: 'photo-nini-native-event', type: 'pageReady' },
      'http://127.0.0.1:4000',
    )
  })

  it('详情沉浸桥接透传安全区查询与开关，返回值保留给页面计算顶部避让', async () => {
    nativeExport.mockResolvedValue({ topInset: 44 })
    await expect(nativeShell.getSafeAreaInsets()).resolves.toEqual({ topInset: 44 })
    await expect(nativeShell.setDetailImmersive({ enabled: true })).resolves.toEqual({ topInset: 44 })
    expect(nativeExport).toHaveBeenNthCalledWith(1, 'photo_nini', { method: 'getSafeAreaInsets', options: {} })
    expect(nativeExport).toHaveBeenNthCalledWith(2, 'photo_nini', { method: 'setDetailImmersive', options: { enabled: true } })
  })

  it('主题桥接保留深色标记并可携带当前头部颜色；旧APK只读取 dark 不影响兼容', async () => {
    nativeExport.mockResolvedValue({})
    await expect(nativeShell.setTheme({ dark: false, statusBarColor: '#f3f7fe' })).resolves.toEqual({})
    await expect(nativeShell.setTheme({ dark: true })).resolves.toEqual({})
    expect(nativeExport).toHaveBeenNthCalledWith(1, 'photo_nini', { method: 'setTheme', options: { dark: false, statusBarColor: '#f3f7fe' } })
    expect(nativeExport).toHaveBeenNthCalledWith(2, 'photo_nini', { method: 'setTheme', options: { dark: true } })
  })
})
