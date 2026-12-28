import { afterEach, describe, expect, it } from 'vitest'
import type { InspirationRecord } from './api/types'
import {
  adjacentGalleryDetailID,
  appendGalleryDetailPage,
  clearGalleryDetailSequence,
  galleryDetailSequence,
  galleryDetailSequenceForScope,
  saveGalleryDetailSequence,
  setGalleryDetailCurrent,
} from './galleryDetailSequence'

const record = (id: string) => ({ business_id: id } as InspirationRecord)

function fixture() {
  return {
    token: 'token-1', scope: 'scope-1', ids: ['a', 'b'], records: [record('a'), record('b')],
    currentId: 'a', total: 4, page: 1, pageSize: 2, request: { sort: 'created_desc' as const },
  }
}

afterEach(() => clearGalleryDetailSequence())

describe('灵感库详情滑动来源序列', () => {
  it('只有账号范围与历史 token 同时匹配才返回序列', () => {
    saveGalleryDetailSequence(fixture())
    expect(galleryDetailSequence('scope-1', 'token-1')?.currentId).toBe('a')
    expect(galleryDetailSequence('scope-2', 'token-1')).toBeNull()
    expect(galleryDetailSequence('scope-1', 'token-2')).toBeNull()
    expect(galleryDetailSequenceForScope('scope-1')?.ids).toEqual(['a', 'b'])
    expect(galleryDetailSequenceForScope('scope-2')).toBeNull()
  })

  it('相邻图片只按当前顺序返回，首尾不循环', () => {
    expect(adjacentGalleryDetailID(['a', 'b', 'c'], 'a', 1)).toBe('b')
    expect(adjacentGalleryDetailID(['a', 'b', 'c'], 'b', -1)).toBe('a')
    expect(adjacentGalleryDetailID(['a', 'b', 'c'], 'c', 1)).toBe('')
    expect(adjacentGalleryDetailID(['a', 'b', 'c'], 'a', -1)).toBe('')
    expect(adjacentGalleryDetailID(['a', 'b', 'c'], 'missing', 1)).toBe('')
  })

  it('滑动切换只更新指针；下一页记录去重追加并更新页码与总数', () => {
    saveGalleryDetailSequence(fixture())
    expect(setGalleryDetailCurrent('scope-1', 'token-1', 'b')).toBe(true)
    expect(setGalleryDetailCurrent('scope-1', 'token-1', 'missing')).toBe(false)
    expect(setGalleryDetailCurrent('scope-1', 'wrong', 'a')).toBe(false)
    expect(galleryDetailSequenceForScope('scope-1')?.currentId).toBe('b')
    const appended = appendGalleryDetailPage('scope-1', 'token-1', [record('b'), record('c'), record('d')], 2, 5)
    expect(appended?.ids).toEqual(['a', 'b', 'c', 'd'])
    expect(appended?.records.map(item => item.business_id)).toEqual(['a', 'b', 'c', 'd'])
    expect(appended?.page).toBe(2)
    expect(appended?.total).toBe(5)
    expect(appendGalleryDetailPage('scope-1', 'wrong', [record('z')], 3, 6)).toBeNull()
    expect(galleryDetailSequenceForScope('scope-1')?.ids).not.toContain('z')
  })

  it('清理后旧 token 不能再读取或追加', () => {
    saveGalleryDetailSequence(fixture())
    clearGalleryDetailSequence()
    expect(galleryDetailSequence('scope-1', 'token-1')).toBeNull()
    expect(appendGalleryDetailPage('scope-1', 'token-1', [record('c')], 2, 3)).toBeNull()
  })
})
