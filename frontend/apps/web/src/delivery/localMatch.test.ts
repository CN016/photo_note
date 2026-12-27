import { describe, expect, it } from 'vitest'
import { matchPairs } from './localMatch'
const photo = { business_id: 'test', filename: 'A1.JPG', group_name: '旅拍/1' }
const jpg = (name: string) => ({ name, raw: false, bytes: 123 })
const raw = (name: string) => ({ name, raw: true, bytes: 456 })
describe('Windows 原片匹配', () => {
  it('同组的 JPG、RAW 分别匹配，忽略大小写和多个根目录', () => {
    const rows = matchPairs([photo], [jpg('旅拍/1/a1.jpeg'), raw('相机/旅拍/1/A1.NEF'), raw('旅拍/2/A1.ARW')])
    expect(rows.map(row => row.chosen)).toEqual([0, 1])
  })
  it('同组缺失 RAW 时不从其他组补入，同名目录按完整路径段匹配', () => {
    const rows = matchPairs([photo], [jpg('1/a1.jpg'), raw('别的旅拍/1/A1.RAF')])
    expect(rows[0]?.chosen).toBe(0)
    expect(rows[1]?.candidates).toEqual([])
  })
  it('相同格式重复时不猜，缺失也不生成文件', () => {
    const rows = matchPairs([photo], [raw('A/a1.nef'), raw('B/A1.cr3')])
    expect(rows.map(row => row.chosen)).toEqual([undefined, undefined])
    expect(rows.map(row => row.candidates)).toEqual([[], [0, 1]])
  })
})
