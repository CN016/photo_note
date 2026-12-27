import type { OriginalCandidate } from '../../../../packages/platform-adapters'
import type { DeliveryPhoto } from '../api/delivery'

export type MatchRow = {
  key: string
  photo: Pick<DeliveryPhoto, 'business_id' | 'group_name' | 'filename'>
  raw: boolean
  candidates: number[]
  chosen?: number
}

/** 上传目录通常包含拍摄根目录，原片库可能比上传多一层。按完整目录段比较，防止 A/1 与 BA/1 误匹配。 */
const normalize = (v: string) => v.normalize('NFC').replaceAll('\\', '/').toLowerCase()
const stem = (v: string) => normalize(v).split('/').pop()!.replace(/\.[^.]+$/, '')
function sameGroup(path: string, group: string) {
  const folder = normalize(path).split('/').slice(0, -1).join('/')
  const name = normalize(group).replace(/^\/+|\/+$/g, '')
  return Boolean(folder && name) && (folder === name || folder.endsWith('/' + name) || name.endsWith('/' + folder))
}

/** 先按主名索引再拆分 JPG 和 RAW。同名遇到多目录或同组多格式，留给用户逐项选择。 */
export function matchPairs(photos: MatchRow['photo'][], files: OriginalCandidate[]): MatchRow[] {
  const index = new Map<string, number[]>()
  files.forEach((file, id) => {
    const key = stem(file.name)
    const ids = index.get(key) || []
    ids.push(id)
    index.set(key, ids)
  })
  return photos.flatMap(photo => {
    const all = index.get(stem(photo.filename)) || []
    const grouped = all.filter(id => sameGroup(files[id]!.name, photo.group_name))
    const candidates = grouped.length ? grouped : all
    // 组内只有 JPG 而其他目录另有同名 RAW 时，不能自动拼入另一组的照片。
    return [false, true].map(raw => {
      const options = candidates.filter(id => files[id]!.raw === raw)
      return { key: photo.business_id + (raw ? '-raw' : '-jpg'), photo, raw, candidates: options,
        chosen: options.length === 1 ? options[0] : undefined }
    })
  })
}
