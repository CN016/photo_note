import { describe, expect, it } from 'vitest'
import { sortShootingOrder } from './ordering'

const photo = (filename: string, group_name = '') => ({ filename, group_name })

describe('交付拍摄顺序', () => {
  it('文件名按自然数字顺序排列，DSC_2 在 DSC_10 之前', () => {
    const sorted = sortShootingOrder([photo('DSC_10.JPG'), photo('DSC_2.JPG'), photo('DSC_1.JPG')])
    expect(sorted.map(item => item.filename)).toEqual(['DSC_1.JPG', 'DSC_2.JPG', 'DSC_10.JPG'])
  })

  it('同一文件名按分组兜底，不修改原数组', () => {
    const input = [photo('A.JPG', 'B'), photo('A.JPG', 'A')]
    const sorted = sortShootingOrder(input)
    expect(sorted.map(item => item.group_name)).toEqual(['A', 'B'])
    expect(input.map(item => item.group_name)).toEqual(['B', 'A'])
  })

  it('大小写和扩展名不改变自然顺序', () => {
    const sorted = sortShootingOrder([photo('img12.jpg'), photo('IMG2.JPG'), photo('img1.jpg')])
    expect(sorted.map(item => item.filename)).toEqual(['img1.jpg', 'IMG2.JPG', 'img12.jpg'])
  })
})
