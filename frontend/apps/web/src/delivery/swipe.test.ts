import { describe, expect, it } from 'vitest'
import { detectHorizontalSwipe, type SwipePoint } from './swipe'

const point = (x: number, y: number, time = 0): SwipePoint => ({ x, y, time })

describe('大图左右滑动', () => {
  it('向左滑返回下一张，向右滑返回上一张', () => {
    expect(detectHorizontalSwipe(point(300, 200, 0), point(100, 205, 180))).toBe('next')
    expect(detectHorizontalSwipe(point(100, 200, 0), point(300, 195, 180))).toBe('previous')
  })

  it('距离不足、纵向占优或时间过长不切换', () => {
    expect(detectHorizontalSwipe(point(100, 100, 0), point(112, 100, 100))).toBeNull()
    expect(detectHorizontalSwipe(point(100, 100, 0), point(250, 400, 100))).toBeNull()
    expect(detectHorizontalSwipe(point(100, 100, 0), point(300, 100, 1200))).toBeNull()
  })

  it('轻轻短划 16px 即可切换，纵向占优仍不触发', () => {
    // 向左滑 16px 到下一张，向右滑 16px 到上一张。
    expect(detectHorizontalSwipe(point(100, 100, 0), point(84, 100, 120))).toBe('next')
    expect(detectHorizontalSwipe(point(100, 100, 0), point(116, 100, 120))).toBe('previous')
    expect(detectHorizontalSwipe(point(100, 100, 0), point(116, 130, 120))).toBeNull()
  })

  it('阈值和时间可配置', () => {
    expect(detectHorizontalSwipe(point(20, 0, 0), point(0, 0, 10), { threshold: 10 })).toBe('next')
    expect(detectHorizontalSwipe(point(0, 0, 0), point(100, 0, 100), { maxDuration: 50 })).toBeNull()
  })
})
