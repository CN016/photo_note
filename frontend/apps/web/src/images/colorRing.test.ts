import { describe, expect, it } from 'vitest'
import { buildColorRingSegments } from './colorRing'

const circumference = 2 * Math.PI * 46
const palette = [{ hex: '#B8B9B7', percentage: 31.06 }, { hex: '#9A9995', percentage: 9.7 }]

describe('颜色画像色环', () => {
  it('按累计占比生成主色和其他颜色扇区', () => {
    const segments = buildColorRingSegments(palette, 59.24, '其他颜色', circumference)
    expect(segments.map(segment => segment.key)).toEqual(['#B8B9B7-0', '#9A9995-1', 'other'])
    expect(segments.map(segment => segment.start)).toEqual([0, 31.06, 40.76])
    expect(segments[2].label).toBe('其他颜色')
  })

  it('没有其他颜色时不添加空扇区', () => {
    const segments = buildColorRingSegments(palette, 0, '其他颜色', circumference)
    expect(segments).toHaveLength(2)
  })

  it('极小占比仍保留最小可见宽度', () => {
    const segments = buildColorRingSegments([{ hex: '#000000', percentage: 0.01 }, { hex: '#FFFFFF', percentage: 99.99 }], 0, '其他颜色', circumference)
    expect(segments[0].dash).toBe(0.8)
    expect(segments[1].start).toBe(0.01)
  })
})
