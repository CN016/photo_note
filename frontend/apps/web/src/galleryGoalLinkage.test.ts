import { describe, expect, it } from 'vitest'
import { galleryDayGoalView, galleryGoalFocusDay } from './galleryGoalLinkage'
import type { InspirationDay, InspirationGoalStatus } from './api/types'

const row = (saved_count: number, target: number | null, day = '2026-12-21'): InspirationDay => ({ day, saved_count, target })
const goal = (enabled: boolean, target: number): InspirationGoalStatus['goal'] => ({ enabled, target, reminder_time: '20:00' })

describe('日历存图目标统一口径', () => {
  it('目标胶囊跟随单日筛选，未选日期或使用日期区间时跟随今天', () => {
    expect(galleryGoalFocusDay('2026-12-21', '2026-12-30')).toBe('2026-12-21')
    expect(galleryGoalFocusDay('', '2026-12-30')).toBe('2026-12-30')
  })

  it('同一天的存图次数、目标和进度只解析一次，目标环、细线与胶囊不会各算一套', () => {
    expect(galleryDayGoalView(row(10, 5), 8, goal(true, 7))).toEqual({
      saved: 10,
      target: 5,
      progress: 1,
      achieved: true,
    })
    expect(galleryDayGoalView(row(7, 8), 5, goal(true, 5))).toEqual({
      saved: 7,
      target: 8,
      progress: 0.875,
      achieved: false,
    })
  })

  it('历史目标快照缺失时回退当前已启用目标，当前未启用时没有快照就不伪造目标', () => {
    expect(galleryDayGoalView(row(10, null), 8, goal(true, 5))).toEqual({
      saved: 10,
      target: 5,
      progress: 1,
      achieved: true,
    })
    expect(galleryDayGoalView(row(10, null), 8, goal(false, 5))).toEqual({
      saved: 10,
      target: 0,
      progress: 0,
      achieved: false,
    })
    // 历史快照仍有效时，即使当前目标关闭也保留当天的历史目标口径。
    expect(galleryDayGoalView(row(4, 8), 3, goal(false, 5))).toMatchObject({ saved: 4, target: 8, progress: 0.5, achieved: false })
  })

  it('活动行缺失时兼容旧数据回退当前图片数，但两种情况都与日期格和目标胶囊共用同一结果', () => {
    expect(galleryDayGoalView(undefined, 10, goal(true, 5))).toEqual({
      saved: 10,
      target: 5,
      progress: 1,
      achieved: true,
    })
    expect(galleryDayGoalView(undefined, 10, undefined)).toEqual({
      saved: 10,
      target: 0,
      progress: 0,
      achieved: false,
    })
  })

  it('成功存图后删除图片不回减历史次数，活动行优先于当前图片数量', () => {
    const deletedButSaved = galleryDayGoalView(row(10, 5), 8, goal(true, 5))
    expect(deletedButSaved.saved).toBe(10)
    expect(deletedButSaved.achieved).toBe(true)
    // 当前图片数只影响活动行缺失时的回退，不会在活动行已存在时混入目标或徽标。
    expect(deletedButSaved.saved).not.toBe(8)
  })

  it('异常计数收口为非负整数，避免负库存、NaN 或小数破坏进度与徽标', () => {
    expect(galleryDayGoalView(row(-4, -2), -3, goal(true, 3.9))).toEqual({
      saved: 0,
      target: 3,
      progress: 0,
      achieved: false,
    })
    expect(galleryDayGoalView({ day: '2026-12-21', saved_count: Number.NaN, target: null }, 2.8, goal(true, 5))).toEqual({
      saved: 0,
      target: 5,
      progress: 0,
      achieved: false,
    })
  })
})
