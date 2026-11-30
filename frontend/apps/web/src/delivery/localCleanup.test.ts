import { describe, expect, it } from 'vitest'
import { planLocalCleanup, removeLocalFiles, type LocalDirectoryHandle, type LocalFileEntry } from './localCleanup'

const photo = (filename: string, options: { group?: string; rating?: number; id?: string } = {}) => ({
  business_id: options.id || filename,
  filename,
  group_name: options.group || '',
  rating: options.rating ?? 1,
  kind: 'proof' as const,
})

const entry = (path: string, size = 100): LocalFileEntry => ({ name: path.split('/').pop() || path, path, size })

/** 用内存目录模拟浏览器句柄，只记录删除目标，不接触真实文件。 */
function fakeRoot() {
  const removed: string[] = []
  const directory = (prefix: string): LocalDirectoryHandle => ({
    kind: 'directory',
    name: prefix || 'root',
    values: async function* () { /* 删除测试不遍历目录。 */ },
    getDirectoryHandle: async (name: string) => directory(prefix + name + '/'),
    removeEntry: async (name: string) => { removed.push(prefix + name) },
  })
  return { root: directory(''), removed }
}

describe('交付一星照片本机清理', () => {
  it('按完整文件名匹配原片，并删除同目录同名 RAW', () => {
    const plan = planLocalCleanup([photo('A.JPG', { group: '婚礼' }), photo('B.JPG')], [
      entry('婚礼/A.JPG', 100), entry('婚礼/A.ARW', 900), entry('婚礼/A.XMP', 10), entry('B.JPG', 200),
    ])
    expect(plan.matched).toBe(2)
    expect(plan.items[0]!.raws.map(item => item.name)).toEqual(['A.ARW'])
    expect(plan.originalBytes).toBe(300)
    expect(plan.rawBytes).toBe(900)
  })
  it('同名文件有歧义时不自动选择，未找到单独统计', () => {
    const plan = planLocalCleanup([photo('A.JPG'), photo('B.JPG')], [entry('一/A.JPG'), entry('二/A.JPG')])
    expect(plan.ambiguous).toBe(1)
    expect(plan.missing).toBe(1)
    expect(plan.items[0]!.original).toBeUndefined()
  })
  it('分组提示可消除同名歧义，RAW 必须同目录同主名', () => {
    const plan = planLocalCleanup([photo('C.JPG', { group: '外景' })], [entry('棚拍/C.JPG'), entry('外景/C.JPG'), entry('外景/D.CR3'), entry('其他/C.ARW')])
    expect(plan.items[0]!.original?.path).toBe('外景/C.JPG')
    expect(plan.items[0]!.raws).toHaveLength(0)
  })
  it('只规划低星照片，默认只清理一星，可扩展到二星', () => {
    const photos = [photo('A.JPG', { rating: 2 }), photo('B.JPG', { rating: 3 }), { ...photo('C.JPG'), kind: 'final' as const }]
    const entries = [entry('A.JPG'), entry('B.JPG'), entry('C.JPG')]
    expect(planLocalCleanup(photos, entries).items).toHaveLength(0)
    expect(planLocalCleanup(photos, entries, 2).matched).toBe(1)
  })
  it('可选同时删除原片和 RAW，并报告失败项', async () => {
    const plan = planLocalCleanup([photo('A.JPG')], [entry('图/A.JPG', 100), entry('图/A.CR3', 900)])
    const { root, removed } = fakeRoot()
    const result = await removeLocalFiles(root, plan, { deleteOriginals: true, deleteRaw: true })
    expect(result).toEqual({ originals: 1, raws: 1, failed: [] })
    expect(removed).toEqual(['图/A.JPG', '图/A.CR3'])
  })
})
