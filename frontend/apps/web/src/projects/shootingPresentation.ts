import type { ProjectShooting } from '../api/types'

/** 拍摄坐标是否完整；只有经纬度都在有效范围内时才允许按精确位置生成导航链接。 */
export function hasShootingCoordinates(shooting: Pick<ProjectShooting, 'location_lat' | 'location_lng'>): boolean {
  const { location_lat: lat, location_lng: lng } = shooting
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

/**
 * 卡片使用的时间范围，只显示北京时间的具体时段（如 14:00~17:00），日期由日历上下文表达。
 * 返回空字符串交给模板显示“时间待定”；跨日结束时间仍按其实际时刻展示。
 */
export function shootingTimeRangeLabel(shooting: ProjectShooting | undefined, locale: string): string {
  if (!shooting?.start_at) return ''
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const format = (value: string | null): string => {
    if (!value) return ''
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '' : formatter.format(date)
  }
  const start = format(shooting.start_at)
  if (!start) return ''
  const end = format(shooting.end_at)
  return end ? `${start}~${end}` : start
}

/**
 * 为地点卡片生成高德地图跳转：有 WGS84 坐标时按精确位置打开并尝试唤起导航客户端，
 * 只有地点文字时使用关键词搜索。用户点击外链前不会向地图服务发送任何位置数据。
 */
export function shootingNavigationUrl(shooting: Pick<ProjectShooting, 'location' | 'location_lat' | 'location_lng'>): string {
  const location = shooting.location.trim()
  if (hasShootingCoordinates(shooting)) {
    const params = [
      `position=${shooting.location_lng},${shooting.location_lat}`,
      'coordinate=wgs84',
      'callnative=1',
    ]
    if (location) params.push(`name=${encodeURIComponent(location)}`)
    return `https://uri.amap.com/marker?${params.join('&')}`
  }
  if (!location) return ''
  return `https://uri.amap.com/search?keyword=${encodeURIComponent(location)}&callnative=1`
}
