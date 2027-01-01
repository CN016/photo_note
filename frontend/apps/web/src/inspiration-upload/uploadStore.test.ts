import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/types'

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  createInspiration: vi.fn(),
  readMetadata: vi.fn(),
  previewUrl: vi.fn(),
  decode: vi.fn(),
  analyze: vi.fn(),
  makeWorking: vi.fn(),
  releaseCanvas: vi.fn(),
  persistFailed: vi.fn(),
  loadFailedFile: vi.fn(),
  deleteFailed: vi.fn(),
}))

vi.mock('../api/client', () => ({
  api: { upload: mocks.upload, createInspiration: mocks.createInspiration },
}))
vi.mock('../../../../packages/image-processing/src', () => ({
  readInspirationImageMetadata: mocks.readMetadata,
  previewJpeg: mocks.previewUrl,
  decodeImagePreview: mocks.decode,
  analyzeImageColors: mocks.analyze,
  makeWorkingJpeg: mocks.makeWorking,
  releaseCanvas: mocks.releaseCanvas,
}))
vi.mock('../../../../packages/platform-adapters', () => ({ isAndroid: () => false }))
vi.mock('../i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))
vi.mock('./failedUploadStore', () => ({
  persistFailedUploadFile: mocks.persistFailed,
  loadFailedUploadFile: mocks.loadFailedFile,
  deleteFailedUploadFiles: mocks.deleteFailed,
}))

import {
  dismissFinishedInspirationUploads, enqueueInspirationFiles, inspirationUploadState,
  isInspirationUploadInProgress, removeInspirationUploadItem, resetInspirationUploads,
  retryInspirationUploadItem, retryStoredFailedUpload,
} from './uploadStore'
import { inspirationUploadHistoryState, upsertInspirationUploadHistory } from './uploadHistory'

const file = (name: string, size = 4) => new File([new Uint8Array(size)], name, { type: 'image/jpeg' })

let baseline = 0

async function waitSettled(target: number): Promise<void> {
  await vi.waitFor(() => expect(inspirationUploadState.settledRevision).toBe(target), { timeout: 3000, interval: 5 })
}

describe('灵感图共享上传队列', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', { revokeObjectURL: vi.fn(), createObjectURL: vi.fn(() => 'blob:preview') })
    resetInspirationUploads()
    baseline = inspirationUploadState.settledRevision
    mocks.upload.mockReset().mockImplementation(async (_blob: Blob, name: string) => ({ storekey: `key-${name}` }))
    mocks.createInspiration.mockReset().mockResolvedValue({})
    mocks.readMetadata.mockReset().mockResolvedValue({ source_file_size: 4, extra: {} })
    mocks.previewUrl.mockReset().mockResolvedValue(new Blob(['preview'], { type: 'image/jpeg' }))
    mocks.decode.mockReset().mockResolvedValue({ canvas: {} })
    mocks.analyze.mockReset().mockReturnValue(null)
    mocks.makeWorking.mockReset().mockResolvedValue(new Blob(['jpg'], { type: 'image/jpeg' }))
    mocks.releaseCanvas.mockReset()
    mocks.persistFailed.mockReset().mockResolvedValue(true)
    mocks.loadFailedFile.mockReset().mockResolvedValue(null)
    mocks.deleteFailed.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    resetInspirationUploads()
    vi.unstubAllGlobals()
  })

  it('选中后自动准备并上传全部图片，全部结束时只通知一次首页刷新', async () => {
    enqueueInspirationFiles(['a.jpg', 'b.jpg', 'c.jpg'].map(name => file(name)))
    expect(inspirationUploadState.items).toHaveLength(3)
    expect(inspirationUploadState.items.every(isInspirationUploadInProgress)).toBe(true)

    await waitSettled(baseline + 1)
    expect(inspirationUploadState.items.every(item => item.stage === 'done')).toBe(true)
    expect(inspirationUploadState.items.every(item => item.sourceImageKey && item.workingImageKey)).toBe(true)
    expect(inspirationUploadState.items.every(item => item.progressLabel === 'inspirationUpload.uploaded')).toBe(true)
    expect(mocks.upload).toHaveBeenCalledTimes(6)
    expect(mocks.createInspiration).toHaveBeenCalledTimes(3)
    expect(inspirationUploadHistoryState.records.map(item => item.fileName).sort()).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
    expect(inspirationUploadHistoryState.records.every(item => item.status === 'done' && item.errorKey === '')).toBe(true)
  })

  it('单张保存失败不阻塞其它图片，重试只补创建记录且不重复上传已成功阶段', async () => {
    let createAttempts = 0
    mocks.createInspiration.mockImplementation(async (_key: string, name: string) => {
      if (name === 'b.jpg' && createAttempts++ === 0) throw new ApiError('internal_error', 'mock failure', 500)
      return {}
    })
    enqueueInspirationFiles(['a.jpg', 'b.jpg', 'c.jpg'].map(name => file(name)))
    await waitSettled(baseline + 1)

    const failed = inspirationUploadState.items.find(item => item.file.name === 'b.jpg')!
    expect(failed.stage).toBe('failed')
    expect(failed.error).toBe('common.errors.internal_error')
    expect(inspirationUploadState.items.filter(item => item.stage === 'done')).toHaveLength(2)
    expect(mocks.upload).toHaveBeenCalledTimes(6)
    expect(inspirationUploadHistoryState.records).toHaveLength(3)
    expect(inspirationUploadHistoryState.records.filter(item => item.status === 'failed')).toEqual([
      expect.objectContaining({ fileName: 'b.jpg', errorKey: 'common.errors.internal_error' }),
    ])
    const createCalls = mocks.createInspiration.mock.calls.length

    retryInspirationUploadItem(failed.id)
    expect(failed.error).toBe('')
    await waitSettled(baseline + 2)
    expect(failed.stage).toBe('done')
    expect(failed.error).toBe('')
    expect(mocks.upload).toHaveBeenCalledTimes(6)
    expect(mocks.createInspiration).toHaveBeenCalledTimes(createCalls + 1)
    expect(inspirationUploadHistoryState.records).toHaveLength(3)
    expect(inspirationUploadHistoryState.records[0]).toMatchObject({ fileName: 'b.jpg', status: 'done', errorKey: '' })
  })

  it('预览失败的图片可重新读取后上传，清除记录只移除已结束条目', async () => {
    mocks.readMetadata.mockRejectedValueOnce(new Error('invalid image'))
    enqueueInspirationFiles([file('bad.jpg'), file('good.jpg')])
    await waitSettled(baseline + 1)

    const bad = inspirationUploadState.items.find(item => item.file.name === 'bad.jpg')!
    expect(bad.stage).toBe('failed')
    expect(bad.previewFailed).toBe(true)
    expect(bad.error).toBe('inspirationUpload.previewFailed')
    expect(inspirationUploadState.items.find(item => item.file.name === 'good.jpg')!.stage).toBe('done')
    expect(inspirationUploadHistoryState.records.find(item => item.fileName === 'bad.jpg')).toMatchObject({ status: 'failed', errorKey: 'inspirationUpload.previewFailed' })
    const uploadCalls = mocks.upload.mock.calls.length

    retryInspirationUploadItem(bad.id)
    await waitSettled(baseline + 2)
    expect(bad.stage).toBe('done')
    expect(bad.previewFailed).toBe(false)
    expect(bad.previewUrl).toBe('blob:preview')
    expect(mocks.upload).toHaveBeenCalledTimes(uploadCalls + 2)
    expect(inspirationUploadHistoryState.records).toHaveLength(2)
    expect(inspirationUploadHistoryState.records.find(item => item.fileName === 'bad.jpg')).toMatchObject({ status: 'done', errorKey: '' })

    dismissFinishedInspirationUploads()
    expect(inspirationUploadState.items).toHaveLength(0)
    expect(inspirationUploadState.settledRevision).toBe(baseline + 2)
  })

  it('完整工作副本解码失败时回退到已生成的 720px 预览并继续保存', async () => {
    mocks.decode.mockRejectedValueOnce(new Error('full resolution decode failed'))
    enqueueInspirationFiles([file('large.jpeg')])
    await waitSettled(baseline + 1)

    const item = inspirationUploadState.items[0]!
    expect(item.stage).toBe('done')
    expect(item.sourceImageKey).toBe('key-large.jpeg')
    expect(item.workingImageKey).toBe('key-large.jpg')
    expect(item.colorAnalysis).toBeNull()
    expect(item.error).toBe('')
    expect(mocks.decode).toHaveBeenCalledTimes(1)
    expect(mocks.makeWorking).not.toHaveBeenCalled()
    expect(mocks.upload).toHaveBeenCalledTimes(2)
    expect(inspirationUploadHistoryState.records[0]).toMatchObject({ fileName: 'large.jpeg', status: 'done', errorKey: '' })
  })

  it('服务端内部错误使用服务端异常提示，不再误报为网络问题', async () => {
    mocks.createInspiration.mockRejectedValue(new ApiError('internal_error', 'mock failure', 500))
    enqueueInspirationFiles([file('server-error.jpg')])
    await waitSettled(baseline + 1)

    const item = inspirationUploadState.items[0]!
    expect(item.stage).toBe('failed')
    expect(item.error).toBe('common.errors.internal_error')
    expect(inspirationUploadHistoryState.records[0]).toMatchObject({ status: 'failed', errorKey: 'common.errors.internal_error' })
  })

  it('上传失败后保存原图到失败文件存储，并把历史记录标记为可直接重新上传', async () => {
    mocks.createInspiration.mockRejectedValue(new ApiError('internal_error', 'mock failure', 500))
    enqueueInspirationFiles([file('retry-me.jpg')])
    await waitSettled(baseline + 1)

    const record = inspirationUploadHistoryState.records.find(item => item.fileName === 'retry-me.jpg')!
    await vi.waitFor(() => expect(record.fileStored).toBe(true), { timeout: 1000 })
    expect(mocks.persistFailed).toHaveBeenCalledTimes(1)
    expect(mocks.persistFailed.mock.calls[0]![0]).toBe(record.id)
    expect(mocks.persistFailed.mock.calls[0]![1]).toBeInstanceOf(File)
  })

  it('历史失败记录直接从失败文件存储重新上传，不打开选图且成功后删除原图', async () => {
    upsertInspirationUploadHistory({
      id: 'stored-failed', fileName: 'stored.jpg', fileSize: 7, status: 'failed', finishedAt: Date.now() - 1000,
      errorKey: 'common.errors.internal_error', fileStored: true,
    })
    mocks.loadFailedFile.mockResolvedValueOnce(new File([new Uint8Array(7)], 'stored.jpg', { type: 'image/jpeg', lastModified: 1234 }))
    const result = await retryStoredFailedUpload('stored-failed')
    expect(result).toBe('queued')
    await waitSettled(baseline + 1)

    expect(mocks.loadFailedFile).toHaveBeenCalledWith('stored-failed')
    expect(mocks.deleteFailed).toHaveBeenCalledWith(['stored-failed'])
    expect(mocks.upload).toHaveBeenCalledTimes(2)
    expect(mocks.createInspiration).toHaveBeenCalledTimes(1)
    expect(inspirationUploadState.items[0]).toMatchObject({ stage: 'done', error: '' })
    expect(inspirationUploadState.items[0]!.file.name).toBe('stored.jpg')
    expect(inspirationUploadState.items[0]!.file.lastModified).toBe(1234)
    expect(inspirationUploadHistoryState.records.filter(item => item.fileName === 'stored.jpg')).toEqual([
      expect.objectContaining({ status: 'done', errorKey: '' }),
    ])
  })

  it('失败原图已丢失时标记为不可直接重试并返回 missing', async () => {
    upsertInspirationUploadHistory({
      id: 'missing-file', fileName: 'missing.jpg', fileSize: 4, status: 'failed', finishedAt: Date.now() - 1000,
      errorKey: 'inspirationUpload.uploadFailed', fileStored: true,
    })
    mocks.loadFailedFile.mockResolvedValueOnce(null)
    const result = await retryStoredFailedUpload('missing-file')
    expect(result).toBe('missing')
    expect(inspirationUploadHistoryState.records.find(item => item.id === 'missing-file')?.fileStored).toBe(false)
    expect(mocks.upload).not.toHaveBeenCalled()
  })

  it('服务端拒绝包含扩展属性的元数据时仅用最小元数据重试创建记录', async () => {
    mocks.readMetadata.mockResolvedValueOnce({ source_file_size: 4, title: 'broken metadata', extra: { 'exifr:xmp:Custom': 'value' } })
    mocks.createInspiration.mockRejectedValueOnce(new ApiError('invalid_request', 'metadata type mismatch', 400))
    enqueueInspirationFiles([file('metadata.jpg')])
    await waitSettled(baseline + 1)

    const item = inspirationUploadState.items[0]!
    expect(item.stage).toBe('done')
    expect(mocks.upload).toHaveBeenCalledTimes(2)
    expect(mocks.createInspiration).toHaveBeenCalledTimes(2)
    expect(mocks.createInspiration.mock.calls[1]![3]).toEqual({ source_file_size: 4, extra: {} })
    expect(inspirationUploadHistoryState.records[0]).toMatchObject({ fileName: 'metadata.jpg', status: 'done', errorKey: '' })
  })

  it('同名图片重新上传成功后清除旧的失败历史', async () => {
    upsertInspirationUploadHistory({
      id: 'old-failed-1805', fileName: '1805.jpg', fileSize: 4, status: 'failed', finishedAt: Date.now() - 1000,
      errorKey: 'inspirationUpload.uploadFailed',
    })
    upsertInspirationUploadHistory({
      id: 'other-failed', fileName: 'other.jpg', fileSize: 4, status: 'failed', finishedAt: Date.now() - 900,
      errorKey: 'inspirationUpload.uploadFailed',
    })
    enqueueInspirationFiles([file('1805.jpg')])
    await waitSettled(baseline + 1)

    expect(inspirationUploadHistoryState.records.filter(record => record.fileName === '1805.jpg')).toEqual([
      expect.objectContaining({ status: 'done', errorKey: '' }),
    ])
    expect(inspirationUploadHistoryState.records.some(record => record.id === 'other-failed')).toBe(true)
  })

  it('已有上传进行中再选新图片会继续排队，全部结束仍只结算一次', async () => {
    const releases: Array<() => void> = []
    mocks.upload.mockImplementation((_blob: Blob, name: string) => new Promise(resolve => {
      releases.push(() => resolve({ storekey: `key-${name}` }))
    }))
    enqueueInspirationFiles([file('first.jpg')])
    await vi.waitFor(() => expect(releases).toHaveLength(1))
    enqueueInspirationFiles([file('second.jpg')])
    expect(inspirationUploadState.items).toHaveLength(2)

    for (let index = 0; index < 100 && !inspirationUploadState.items.every(item => item.stage === 'done'); index += 1) {
      while (releases.length) releases.shift()!()
      await new Promise(resolve => setTimeout(resolve, 2))
    }
    expect(inspirationUploadState.items.every(item => item.stage === 'done')).toBe(true)
    await waitSettled(baseline + 1)
    expect(inspirationUploadState.settledRevision).toBe(baseline + 1)
    expect(mocks.createInspiration).toHaveBeenCalledTimes(2)
  })

  it('切换账号范围会清空队列，旧批次迟到响应不会写入新范围或触发刷新', async () => {
    let resolveCreate: ((value: unknown) => void) | undefined
    mocks.createInspiration.mockImplementation(() => new Promise(resolve => { resolveCreate = resolve }))
    enqueueInspirationFiles([file('slow.jpg')])
    await vi.waitFor(() => expect(resolveCreate).toBeTypeOf('function'))

    resetInspirationUploads()
    expect(inspirationUploadState.items).toHaveLength(0)
    expect(inspirationUploadHistoryState.records).toHaveLength(0)
    resolveCreate!({})
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(inspirationUploadState.items).toHaveLength(0)
    expect(inspirationUploadState.settledRevision).toBe(baseline)
  })

  it('已经成功提交的条目不可从上传页误删', async () => {
    enqueueInspirationFiles([file('ok.jpg')])
    await waitSettled(baseline + 1)
    removeInspirationUploadItem(inspirationUploadState.items[0]!.id)
    expect(inspirationUploadState.items).toHaveLength(1)
  })
})
