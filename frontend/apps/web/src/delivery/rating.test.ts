import { describe, expect, it } from 'vitest'
import { lowStarCSV, lowStarPhotos, matchesPreload, matchesRating, ratingCounts } from './rating'

const photo = (rating: number, kind: 'proof' | 'final' = 'proof') => ({ business_id: `p${rating}-${kind}`, filename: `P${rating}.JPG`, group_name: '', rating, kind, bytes: 10 })

describe('交付星级筛选', () => {
  it('只统计底片并按 0—5 分组', () => {
    const counts = ratingCounts([photo(5), photo(5), photo(1), photo(0), photo(3, 'final')])
    expect(counts[5]).toBe(2)
    expect(counts[1]).toBe(1)
    expect(counts[0]).toBe(1)
    expect(counts[3]).toBe(0)
  })
  it('低星导出默认包含一星和二星，不包含未评星和精修', () => {
    const list = lowStarPhotos([photo(1), photo(2), photo(0), photo(3), photo(2, 'final')])
    expect(list).toHaveLength(2)
    expect(lowStarPhotos([photo(1), photo(2), photo(3)], 1)).toHaveLength(1)
  })
  it('星级筛选与预下载三态互不影响', () => {
    expect(matchesRating(photo(0), '0')).toBe(true)
    expect(matchesRating(photo(4), '5')).toBe(false)
    expect(matchesPreload({ business_id: 'a' }, 'unseen', ['b'], ['c'])).toBe(true)
    expect(matchesPreload({ business_id: 'a' }, 'wanted', ['a'], [])).toBe(true)
    expect(matchesPreload({ business_id: 'a' }, 'skipped', [], ['a'])).toBe(true)
  })
  it('低星清单包含星级和字节数并防止表格公式', () => {
    const csv = lowStarCSV([{ ...photo(1), filename: '=坏图.jpg' }])
    expect(csv).toContain('business_id,filename,group,rating,bytes')
    expect(csv).toContain("'=坏图.jpg")
    expect(csv).toContain(',"1","10"')
  })
})
