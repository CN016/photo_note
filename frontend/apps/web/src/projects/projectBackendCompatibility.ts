import type { ProjectShooting } from '../api/types'

/** 后端开始支持拍摄内容、定位坐标和 shooting_schema_version 请求字段的最低版本。 */
const SHOOTING_CARD_BACKEND_VERSION = [4, 20, 0] as const

/**
 * 判断健康检查返回的后端版本是否支持拍摄策划卡片补充字段。
 * 无法解析或版本低于 4.20.0 时按旧后端处理；旧客户端兼容不能以功能失效或请求 400 为代价。
 */
export function backendSupportsProjectCardDetails(version: string | null | undefined): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/.exec(version?.trim() ?? '')
  if (!match) return false
  const current = match.slice(1, 4).map(Number)
  for (let index = 0; index < SHOOTING_CARD_BACKEND_VERSION.length; index += 1) {
    if (current[index] !== SHOOTING_CARD_BACKEND_VERSION[index]) {
      return current[index]! > SHOOTING_CARD_BACKEND_VERSION[index]!
    }
  }
  return true
}

/**
 * 构造拍摄信息保存载荷。
 * 旧后端启用了未知字段拒绝，必须彻底移除 content/location_lat/location_lng；
 * 新后端则补齐空值，保证新客户端能显式清空内容和定位。
 */
export function projectShootingSavePayload(shooting: ProjectShooting, supportsCardDetails: boolean): ProjectShooting {
  if (!supportsCardDetails) {
    return {
      start_at: shooting.start_at,
      end_at: shooting.end_at,
      location: shooting.location,
      person: shooting.person,
      kind: shooting.kind,
    }
  }
  return {
    ...shooting,
    content: shooting.content ?? '',
    location_lat: shooting.location_lat ?? null,
    location_lng: shooting.location_lng ?? null,
  }
}
