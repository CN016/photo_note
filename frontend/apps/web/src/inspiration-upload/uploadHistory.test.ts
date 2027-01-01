import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  INSPIRATION_UPLOAD_HISTORY_STORAGE_PREFIX, inspirationUploadHistoryState, loadInspirationUploadHistory,
  markInspirationUploadHistoryFileStored, removeInspirationUploadHistoryRecord,
  resetInspirationUploadHistory, resolveFailedInspirationUploadHistory, upsertInspirationUploadHistory, type InspirationUploadHistoryRecord,
} from './uploadHistory'

const records = () => inspirationUploadHistoryState.records
const record = (id: string, status: 'done' | 'failed', finishedAt: number, errorKey = ''): InspirationUploadHistoryRecord => ({
  id, fileName: `${id}.jpg`, fileSize: 100, status, finishedAt, errorKey,
})

function storageKey(userId: string, orgid: number): string {
  return `${INSPIRATION_UPLOAD_HISTORY_STORAGE_PREFIX}${encodeURIComponent(userId)}:${orgid}`
}

describe('灵感图上传历史', () => {
  let values: Map<string, string>

  beforeEach(() => {
    values = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    })
    resetInspirationUploadHistory()
  })

  afterEach(() => {
    resetInspirationUploadHistory()
    vi.unstubAllGlobals()
  })

  it('成功与失败记录按时间倒序持久化，重新进入同一账号空间后恢复', () => {
    const now = Date.now()
    loadInspirationUploadHistory('user-a', -1)
    upsertInspirationUploadHistory(record('success', 'done', now - 2_000))
    upsertInspirationUploadHistory(record('failed', 'failed', now - 1_000, 'common.errors.network'))
    expect(records().map(item => item.id)).toEqual(['failed', 'success'])
    expect(values.has(storageKey('user-a', -1))).toBe(true)

    resetInspirationUploadHistory()
    expect(records()).toHaveLength(0)
    loadInspirationUploadHistory('user-a', -1)
    expect(records().map(item => item.id)).toEqual(['failed', 'success'])
    expect(records()[0]!.status).toBe('failed')
    expect(records()[0]!.errorKey).toBe('common.errors.network')
  })

  it('不同账号或空间使用各自历史，切换后不会读取到其它范围记录', () => {
    loadInspirationUploadHistory('user-a', -1)
    upsertInspirationUploadHistory(record('a', 'done', Date.now()))
    loadInspirationUploadHistory('user-b', -1)
    expect(records()).toHaveLength(0)
    upsertInspirationUploadHistory(record('b', 'failed', Date.now(), 'inspirationUpload.uploadFailed'))
    loadInspirationUploadHistory('user-a', 2)
    expect(records()).toHaveLength(0)
    upsertInspirationUploadHistory(record('a-org', 'done', Date.now()))
    loadInspirationUploadHistory('user-a', -1)
    expect(records().map(item => item.id)).toEqual(['a'])
    loadInspirationUploadHistory('user-b', -1)
    expect(records().map(item => item.id)).toEqual(['b'])
  })

  it('加载时丢弃超过 30 天、字段损坏和未知状态的记录，并限制最多 1000 条', () => {
    const now = Date.now()
    const stored = [
      record('recent', 'done', now - 29 * 24 * 60 * 60 * 1000),
      record('expired', 'failed', now - 31 * 24 * 60 * 60 * 1000, 'common.errors.network'),
      { ...record('corrupt', 'done', now - 1000), status: 'pending' },
      { ...record('nameless', 'done', now - 900), fileName: '' },
    ]
    values.set(storageKey('user-a', -1), JSON.stringify({ schema: 1, records: stored }))
    loadInspirationUploadHistory('user-a', -1)
    expect(records().map(item => item.id)).toEqual(['recent'])

    const many = Array.from({ length: 1005 }, (_, index) => record(`r-${index}`, 'done', now - index * 1000))
    values.set(storageKey('user-a', -1), JSON.stringify({ schema: 1, records: many }))
    loadInspirationUploadHistory('user-a', -1)
    expect(records()).toHaveLength(1000)
    expect(records()[0]!.id).toBe('r-0')
    expect(JSON.parse(values.get(storageKey('user-a', -1))!).records).toHaveLength(1000)
  })

  it('重试结果更新同一条记录并移到最前，不增加重复历史', () => {
    const now = Date.now()
    loadInspirationUploadHistory('user-a', -1)
    upsertInspirationUploadHistory(record('image', 'failed', now - 2000, 'common.errors.network'))
    upsertInspirationUploadHistory(record('other', 'done', now - 1000))
    upsertInspirationUploadHistory(record('image', 'done', now))
    expect(records()).toHaveLength(2)
    expect(records()[0]).toMatchObject({ id: 'image', status: 'done', errorKey: '' })
    expect(records()[1]!.id).toBe('other')
  })

  it('损坏 JSON 或没有存储能力时降级为空历史，不影响调用方', () => {
    loadInspirationUploadHistory('user-a', -1)
    values.set(storageKey('user-a', -1), '{broken')
    loadInspirationUploadHistory('user-a', -1)
    expect(records()).toHaveLength(0)
    vi.unstubAllGlobals()
    expect(() => loadInspirationUploadHistory('user-a', -1)).not.toThrow()
    expect(records()).toHaveLength(0)
  })

  it('同名上传成功后只清除对应失败项，其他失败与成功历史保持不变', () => {
    loadInspirationUploadHistory('user-a', -1)
    upsertInspirationUploadHistory({ ...record('failed-1805', 'failed', Date.now() - 3000, 'inspirationUpload.uploadFailed'), fileName: '1805.jpg' })
    upsertInspirationUploadHistory({ ...record('failed-1805-old', 'failed', Date.now() - 4000, 'inspirationUpload.uploadFailed'), fileName: '1805.jpg' })
    upsertInspirationUploadHistory({ ...record('other-failure', 'failed', Date.now() - 2000, 'common.errors.network'), fileName: 'other.jpg' })
    const success = record('success-1805', 'done', Date.now())
    upsertInspirationUploadHistory({ ...success, fileName: '1805.jpg' })
    const removed = resolveFailedInspirationUploadHistory('1805.jpg')

    expect(removed.sort()).toEqual(['failed-1805', 'failed-1805-old'])
    expect(records().map(item => item.id)).toEqual(['success-1805', 'other-failure'])
    expect(JSON.parse(values.get(storageKey('user-a', -1))!).records.map((item: { id: string }) => item.id)).toEqual(['success-1805', 'other-failure'])
  })

  it('失败原图保存状态可持久化，移除单条失败记录不会影响其他历史', () => {
    loadInspirationUploadHistory('user-a', -1)
    upsertInspirationUploadHistory({ ...record('retryable', 'failed', Date.now(), 'common.errors.network'), fileStored: false })
    markInspirationUploadHistoryFileStored('retryable', true)
    expect(records()[0]!.fileStored).toBe(true)
    expect(JSON.parse(values.get(storageKey('user-a', -1))!).records[0].fileStored).toBe(true)
    resetInspirationUploadHistory()
    loadInspirationUploadHistory('user-a', -1)
    expect(records()[0]!.fileStored).toBe(true)
    removeInspirationUploadHistoryRecord('retryable')
    expect(records()).toHaveLength(0)
  })
})
