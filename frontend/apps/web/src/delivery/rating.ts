import type { DeliveryPhoto } from '../api/delivery'
import { csvCell } from './matching'

/** 星级筛选值；空字符串表示全部，0 表示未评星。 */
export type RatingFilter = '' | '0' | '1' | '2' | '3' | '4' | '5'
/** 预下载三态筛选，用于客户第二天继续查看尚未处理的照片。 */
export type PreloadFilter = '' | 'wanted' | 'skipped' | 'unseen'

/** 统计各星级数量，筛片工具栏和低星清理共用同一口径。 */
export function ratingCounts(photos: Pick<DeliveryPhoto, 'rating' | 'kind'>[]) {
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const photo of photos) {
    if (photo.kind !== 'proof') continue
    const value = Number.isInteger(photo.rating) && photo.rating >= 0 && photo.rating <= 5 ? photo.rating : 0
    counts[value] = (counts[value] || 0) + 1
  }
  return counts
}

/** 星级过滤只作用于底片；空筛选或未知值返回全部。 */
export function matchesRating(photo: Pick<DeliveryPhoto, 'rating'>, filter: RatingFilter) {
  if (!filter) return true
  const expected = Number(filter)
  return (Number.isInteger(photo.rating) ? photo.rating : 0) === expected
}

/** 低星导出默认包含一星和二星；未评星和更高星级不进入低星清单。 */
export function lowStarPhotos<T extends Pick<DeliveryPhoto, 'rating' | 'kind'>>(photos: T[], maximum = 2): T[] {
  return photos.filter(photo => photo.kind === 'proof' && (Number(photo.rating) || 0) >= 1 && (Number(photo.rating) || 0) <= maximum)
}

/** 低星清单带星级和字节数，供本地删除前核对；沿用安全 CSV 转义。 */
export function lowStarCSV(photos: Pick<DeliveryPhoto, 'business_id' | 'filename' | 'group_name' | 'rating' | 'bytes'>[]) {
  const rows = photos.map(photo => [photo.business_id, photo.filename, photo.group_name, String(photo.rating), String(photo.bytes)].map(csvCell).join(','))
  return '\ufeff' + ['business_id,filename,group,rating,bytes', ...rows].join('\r\n')
}

/** 预下载筛选：未看只排除已勾选和已跳过的照片，保存后第二天可继续。 */
export function matchesPreload(photo: Pick<DeliveryPhoto, 'business_id'>, filter: PreloadFilter, wanted: string[], skipped: string[]) {
  if (!filter) return true
  const id = photo.business_id
  if (filter === 'wanted') return wanted.includes(id)
  if (filter === 'skipped') return skipped.includes(id)
  return !wanted.includes(id) && !skipped.includes(id)
}
