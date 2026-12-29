import { describe, expect, it } from 'vitest'
import type { ProjectShooting } from '../api/types'
import { backendSupportsProjectCardDetails, projectShootingSavePayload } from './projectBackendCompatibility'

const shooting: ProjectShooting = {
  start_at: '2026-12-29T06:00:00Z',
  end_at: '2026-12-29T09:00:00Z',
  location: '上海外滩',
  person: '九九一家',
  kind: 'photo',
  content: '家庭纪实',
  location_lat: 31.2304,
  location_lng: 121.4737,
}

describe('拍摄策划新旧后端兼容', () => {
  it('仅在后端达到 4.20.0 时启用拍摄内容与定位扩展字段', () => {
    expect(backendSupportsProjectCardDetails('4.20.0')).toBe(true)
    expect(backendSupportsProjectCardDetails('4.20.1')).toBe(true)
    expect(backendSupportsProjectCardDetails('v4.21.0-rc.1')).toBe(true)
    expect(backendSupportsProjectCardDetails('5.0.0')).toBe(true)
    expect(backendSupportsProjectCardDetails('4.19.9')).toBe(false)
    expect(backendSupportsProjectCardDetails('4.18.0')).toBe(false)
    expect(backendSupportsProjectCardDetails('')).toBe(false)
    expect(backendSupportsProjectCardDetails(null)).toBe(false)
    expect(backendSupportsProjectCardDetails('development')).toBe(false)
  })

  it('新后端保存时补齐扩展字段，允许显式清空', () => {
    expect(projectShootingSavePayload(shooting, true)).toEqual(shooting)
    expect(projectShootingSavePayload({ ...shooting, content: '', location_lat: null, location_lng: null }, true)).toEqual({
      ...shooting, content: '', location_lat: null, location_lng: null,
    })
    expect(projectShootingSavePayload({ ...shooting, content: undefined, location_lat: undefined, location_lng: undefined }, true)).toEqual({
      ...shooting, content: '', location_lat: null, location_lng: null,
    })
  })

  it('旧后端保存载荷完全移除其不认识的拍摄内容与定位字段', () => {
    const legacy = projectShootingSavePayload(shooting, false)
    expect(legacy).toEqual({
      start_at: shooting.start_at, end_at: shooting.end_at, location: shooting.location, person: shooting.person, kind: shooting.kind,
    })
    expect('content' in legacy).toBe(false)
    expect('location_lat' in legacy).toBe(false)
    expect('location_lng' in legacy).toBe(false)
  })
})
