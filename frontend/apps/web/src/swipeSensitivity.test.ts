import { describe, expect, it } from 'vitest'
import {
  SWIPE_DISTANCE_MIN_PX,
  SWIPE_FLICK_MIN_PX,
  SWIPE_FLICK_VELOCITY,
  pagerSwipeDirection,
  swipeDistanceThreshold,
} from './swipeSensitivity'

describe('全站横向切换灵敏度', () => {
  it('距离阈值按容器宽度 8% 计算，至少 16px，可限制宽屏上限', () => {
    expect(SWIPE_DISTANCE_MIN_PX).toBe(16)
    expect(SWIPE_FLICK_MIN_PX).toBe(8)
    expect(SWIPE_FLICK_VELOCITY).toBe(0.18)
    expect(swipeDistanceThreshold(430)).toBeCloseTo(34.4)
    expect(swipeDistanceThreshold(100)).toBe(16)
    expect(swipeDistanceThreshold(1600)).toBeCloseTo(128)
    expect(swipeDistanceThreshold(1600, 56)).toBe(56)
    expect(swipeDistanceThreshold(Number.NaN)).toBe(16)
  })

  it('达到 8% 宽度即切换，方向对应上一张/下一张', () => {
    // 430px 宽度阈值为 34.4px：34px 回弹，35px 切到下一张。
    expect(pagerSwipeDirection(-34, 430)).toBe(0)
    expect(pagerSwipeDirection(-35, 430)).toBe(1)
    expect(pagerSwipeDirection(34, 430)).toBe(0)
    expect(pagerSwipeDirection(35, 430)).toBe(-1)
    // 很窄的容器仍有 16px 下限。
    expect(pagerSwipeDirection(-15, 200)).toBe(0)
    expect(pagerSwipeDirection(-16, 200)).toBe(1)
  })

  it('轻轻短划达到最小位移与速度即可切换，慢速短拖和停顿后松手不误触', () => {
    // 8px 且速度 0.18px/ms：不到距离阈值也切换。
    expect(pagerSwipeDirection(-8, 430, -0.18)).toBe(1)
    expect(pagerSwipeDirection(8, 430, 0.18)).toBe(-1)
    // 位移不足 8px 或速度不足 0.18px/ms 不切换。
    expect(pagerSwipeDirection(-7, 430, -1)).toBe(0)
    expect(pagerSwipeDirection(-8, 430, -0.17)).toBe(0)
    expect(pagerSwipeDirection(8, 430, 0.17)).toBe(0)
    // 方向相反的旧速度不能把回拖误判成翻页。
    expect(pagerSwipeDirection(-8, 430, 0.8)).toBe(0)
    expect(pagerSwipeDirection(8, 430, -0.8)).toBe(0)
    // 20px 的慢速短拖不到 34.4px，不切换。
    expect(pagerSwipeDirection(-20, 430, -0.05)).toBe(0)
    // 20px 的轻扫可以切换。
    expect(pagerSwipeDirection(-20, 430, -0.5)).toBe(1)
    // 非法数值不会产生方向。
    expect(pagerSwipeDirection(Number.NaN, 430, 1)).toBe(0)
    expect(pagerSwipeDirection(-20, 430, Number.NaN)).toBe(0)
  })
})
