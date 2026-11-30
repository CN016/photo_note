import type { DeliveryPhoto } from '../api/delivery'

/** 相机文件名通常包含递增序号；按自然顺序比较，避免 DSC_10 排在 DSC_2 前面。 */
const collator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' })

/** 交付网格按拍摄顺序展示：先文件名自然序，再分组和文件名本身兜底。 */
export function compareShootingOrder(a: Pick<DeliveryPhoto, 'filename' | 'group_name'>, b: Pick<DeliveryPhoto, 'filename' | 'group_name'>) {
  const byName = collator.compare(a.filename, b.filename)
  if (byName !== 0) return byName
  return collator.compare(a.group_name || '', b.group_name || '')
}

/** 返回新数组，不修改原资产列表；并发上传完成顺序不影响客户看到的拍摄顺序。 */
export function sortShootingOrder<T extends Pick<DeliveryPhoto, 'filename' | 'group_name'>>(photos: T[]): T[] {
  return [...photos].sort(compareShootingOrder)
}
