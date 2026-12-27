import type { DeliveryPhoto, DeliveryRound, DeliverySettings } from '../api/delivery'
import { sortShootingOrder } from './ordering'

/** 字段白名单与服务端严格 JSON 定义一致。编辑时绝不回传任务版本、空间、策划或分享状态。 */
export function settingsForm(task?: DeliverySettings): DeliverySettings {
  return {
    title: task?.title ?? '', customer: task?.customer ?? '', description: task?.description ?? '',
    internal_note: task?.internal_note ?? '', limit_mode: task?.limit_mode ?? 'max',
    selection_limit: task?.selection_limit ?? 20, publish_min_rating: task?.publish_min_rating || 2,
    deadline: task?.deadline ?? null, expires_at: task?.expires_at ?? null,
    allow_original: !!task?.allow_original, allow_download: task?.allow_download ?? true,
    allow_revision: !!task?.allow_revision, access_code: '', clear_access_code: false,
  }
}

/** 以当前已发布的替代关系确定交付范围。草稿不覆盖旧成片，同一底片的独立赠片继续保留。 */
export function publishedFinals(photos: DeliveryPhoto[]) {
  const published = photos.filter(photo => photo.kind === 'final' && photo.published_batch > 0)
  const replaced = new Set(published.map(photo => photo.previous_id).filter(Boolean))
  return published.filter(photo => !replaced.has(photo.business_id))
}

/** 摄影师与客户查看同一轮的照片快照，补传、未达发布星级的底片不混入选片结果。 */
export function roundProofs(photos: DeliveryPhoto[], round?: Pick<DeliveryRound, 'photo_ids'>) {
  const ids = new Set(round?.photo_ids)
  return photos.filter(photo => photo.kind === 'proof' && ids.has(photo.business_id))
}

/** 数量不符是可编辑的表单问题，不能走设备冲突重试或锁死星级。 */
export function canSubmitCount(round: Pick<DeliveryRound, 'limit_mode' | 'selection_limit'>, count: number) {
  return round.limit_mode === 'unlimited' || (round.limit_mode === 'exact' ? count === round.selection_limit : count <= round.selection_limit)
}

/** 依拍摄自然序分包，预算包括目录项；单文件已超限则在创建任何导出作业前报告。 */
export function exportParts(photos: DeliveryPhoto[], budget: number) {
  const parts: DeliveryPhoto[][] = []
  let bytes = 0
  for (const photo of sortShootingOrder(photos)) {
    const size = photo.bytes + 512 + 2 * new TextEncoder().encode(photo.filename).length
    if (size + 22 > budget) throw new Error('single_file_too_large')
    if (!parts.length || bytes + size > budget) {
      parts.push([])
      bytes = 22
    }
    parts[parts.length - 1]!.push(photo)
    bytes += size
  }
  return parts
}

/** 与服务端按 Unicode 码点计数一致，避免 UTF-16 截断组合字符中的代理对。 */
export function noteText(value: string) {
  return Array.from(value).slice(0, 2000).join('')
}
