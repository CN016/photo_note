import { describe, expect, it } from 'vitest'
import type { ProjectShooting } from '../api/types'
import { defaultProjectTitle } from './projectDefaults'
import { hasShootingCoordinates, shootingNavigationUrl, shootingTimeRangeLabel } from './shootingPresentation'

const base: ProjectShooting = {
  start_at: '2026-12-29T06:00:00Z',
  end_at: '2026-12-29T09:00:00Z',
  location: '外滩',
  person: '',
  kind: '',
  content: '',
  location_lat: null,
  location_lng: null,
}

describe('策划卡片拍摄信息展示', () => {
  it('默认标题按系统时间取北京时间的年月日，中英文均可读', () => {
    const newYearInShanghai = new Date('2026-12-31T16:30:00Z')
    expect(defaultProjectTitle('zh-CN', newYearInShanghai)).toBe('2027年1月1日')
    expect(defaultProjectTitle('en-US', newYearInShanghai)).toBe('January 1, 2027')
  })

  it('时间只显示北京时间的具体时段，兼容缺少结束时间和空值', () => {
    expect(shootingTimeRangeLabel(base, 'zh-CN')).toBe('14:00~17:00')
    expect(shootingTimeRangeLabel(base, 'en-US')).toBe('14:00~17:00')
    expect(shootingTimeRangeLabel({ ...base, end_at: null }, 'zh-CN')).toBe('14:00')
    expect(shootingTimeRangeLabel({ ...base, start_at: null }, 'zh-CN')).toBe('')
    expect(shootingTimeRangeLabel({ ...base, start_at: 'invalid' }, 'zh-CN')).toBe('')
  })

  it('地点文字生成搜索导航，完整 WGS84 坐标优先使用精确位置并携带地点名称', () => {
    expect(shootingNavigationUrl(base)).toContain('https://uri.amap.com/search?keyword=')
    expect(shootingNavigationUrl(base)).toContain(encodeURIComponent('外滩'))
    const positioned = { ...base, location: '外滩', location_lat: 31.2304, location_lng: 121.4737 }
    const url = shootingNavigationUrl(positioned)
    expect(url).toContain('https://uri.amap.com/marker?position=121.4737,31.2304')
    expect(url).toContain('coordinate=wgs84')
    expect(url).toContain('callnative=1')
    expect(url).toContain(`name=${encodeURIComponent('外滩')}`)
    expect(shootingNavigationUrl({ ...base, location: '   ' })).toBe('')
  })

  it('只有经纬度都合法才视为已添加精确定位', () => {
    expect(hasShootingCoordinates({ location_lat: 31.2304, location_lng: 121.4737 })).toBe(true)
    expect(hasShootingCoordinates({ location_lat: 0, location_lng: 0 })).toBe(true)
    expect(hasShootingCoordinates({ location_lat: 91, location_lng: 121 })).toBe(false)
    expect(hasShootingCoordinates({ location_lat: 31, location_lng: null })).toBe(false)
    expect(hasShootingCoordinates({ location_lat: Number.NaN, location_lng: 121 })).toBe(false)
  })
})
