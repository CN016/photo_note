import type { InspirationRecord } from './api/types'
import type { InspirationRequestOptions } from './gallerySearch'

/**
 * 灵感库详情左右滑动的来源序列与分页参数。
 * 仅保存在当前标签页内存，不持久化图片或筛选内容；token 绑定一次从图库进入详情的历史条目，
 * scope 绑定账号/空间/会话代次，刷新、直接打开、新标签页或切换空间后自动失效。
 */
export interface GalleryDetailSequence {
  token: string
  scope: string
  ids: string[]
  /** 当前已加载列表记录，用于图库返回时合并滑到下一页后新增的卡片并继续加载更多。 */
  records: InspirationRecord[]
  currentId: string
  total: number
  page: number
  pageSize: number
  /** 打开详情时最近一次成功应用的首屏/分页请求参数，用于滑到已加载末尾时继续取下一页。 */
  request: InspirationRequestOptions
}

let sequence: GalleryDetailSequence | null = null

/** 保存新一轮详情序列；覆盖上一次从图库进入的序列，旧 token 随即失效。 */
export function saveGalleryDetailSequence(value: GalleryDetailSequence): void {
  sequence = value
}

/** 只有 scope 与历史条目 token 同时匹配时才返回序列；不匹配时清空旧值。 */
export function galleryDetailSequence(scope: string, token: string): GalleryDetailSequence | null {
  if (!token || sequence?.scope !== scope || sequence.token !== token) return null
  return sequence
}

/** 图库返回时只按当前账号/空间取最近一次详情序列；scope 不匹配则忽略。 */
export function galleryDetailSequenceForScope(scope: string): GalleryDetailSequence | null {
  return sequence?.scope === scope ? sequence : null
}

/** 当前详情切到相邻图片后同步顺序指针，供返回图库时刷新实际停留的那张。 */
export function setGalleryDetailCurrent(scope: string, token: string, imageID: string): boolean {
  const value = galleryDetailSequence(scope, token)
  if (!value || !value.ids.includes(imageID)) return false
  value.currentId = imageID
  return true
}

/**
 * 把滑到分页末尾时取回的新一页记录追加进序列；按 business_id 去重并保持原顺序。
 * token/scope 已失效时不写入，防止迟到响应污染新一轮详情序列。
 */
export function appendGalleryDetailPage(scope: string, token: string, records: InspirationRecord[], page: number, total: number): GalleryDetailSequence | null {
  const value = galleryDetailSequence(scope, token)
  if (!value) return null
  const known = new Set(value.ids)
  const appended = records.filter(record => !known.has(record.business_id))
  value.ids.push(...appended.map(record => record.business_id))
  value.records.push(...appended)
  value.page = Math.max(value.page, page)
  value.total = total
  return value
}

/** 清理内存序列；用于离开图库去非详情页面、图库卸载或重新从图库打开详情前。 */
export function clearGalleryDetailSequence(): void {
  sequence = null
}

/** 纯函数：返回当前 id 在序列中向左/向右相邻的图片；首尾或越界返回空字符串。 */
export function adjacentGalleryDetailID(ids: readonly string[], currentId: string, delta: -1 | 1): string {
  const index = ids.indexOf(currentId)
  if (index < 0) return ''
  return ids[index + delta] ?? ''
}
