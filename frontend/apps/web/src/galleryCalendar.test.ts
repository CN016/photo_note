import { describe, expect, it } from 'vitest'
import {
  galleryCalendarDays,
  galleryCalendarWeekCount,
  galleryChinaDay,
  galleryMonthLabel,
  galleryMonthName,
  galleryMonthOf,
  galleryMonthRange,
  gallerySelectedDay,
  galleryWeekdayLabels,
  shiftGalleryMonth,
} from './galleryCalendar'

describe('灵感库日历检索工具', () => {
  it('日期数据保持 6 行 42 格，周一开头，供组件定位每日日期', () => {
    const december = galleryCalendarDays('2026-12')
    expect(december).toHaveLength(42)
    // 2026-12-01 是周二，周一开头时前面补 1 格；31 天后仍有空位。
    expect(december[0]).toBe('')
    expect(december[1]).toBe('2026-12-01')
    expect(december[31]).toBe('2026-12-31')
    expect(december.slice(32)).toEqual(Array(10).fill(''))

    const february = galleryCalendarDays('2026-02')
    expect(february).toHaveLength(42)
    // 2026-02-01 是周日，前面补 6 格；只有 4 周数据也补满 6 行。
    expect(february.slice(0, 6)).toEqual(Array(6).fill(''))
    expect(february[6]).toBe('2026-02-01')
    expect(february[33]).toBe('2026-02-28')
    expect(february.slice(34)).toEqual(Array(8).fill(''))
    expect(february.filter(Boolean)).toHaveLength(28)
  })

  it('按月份实际周数铺满固定高度：12月与2月为 5 周、3月为 6 周、2021年2月为 4 周', () => {
    expect(galleryCalendarWeekCount('2026-12')).toBe(5)
    expect(galleryCalendarWeekCount('2026-02')).toBe(5)
    expect(galleryCalendarWeekCount('2026-03')).toBe(6)
    expect(galleryCalendarWeekCount('2026-08')).toBe(6)
    expect(galleryCalendarWeekCount('2021-02')).toBe(4)
  })

  it('月份范围正确覆盖闰年与跨年切换', () => {
    expect(galleryMonthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(galleryMonthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(galleryMonthRange('2026-04')).toEqual({ from: '2026-04-01', to: '2026-04-30' })
    expect(shiftGalleryMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftGalleryMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftGalleryMonth('2026-12', -2)).toBe('2026-10')
  })

  it('用北京时间确定今天与默认月份，跨 UTC 日期也正确', () => {
    expect(galleryChinaDay(new Date('2026-12-27T15:30:00Z'))).toBe('2026-12-27')
    expect(galleryChinaDay(new Date('2026-12-27T16:30:00Z'))).toBe('2026-12-28')
    expect(galleryMonthOf('2026-12-28')).toBe('2026-12')
    expect(galleryMonthOf('')).toMatch(/^\d{4}-\d{2}$/)
  })

  it('月份标题与周标签跟随语言，选中日期只在起止相同时成立', () => {
    expect(galleryMonthLabel('2026-12', 'zh-CN')).toContain('2026')
    expect(galleryMonthLabel('2026-12', 'en-US')).toContain('December')
    expect(galleryMonthName(12, 'zh-CN')).toBe('12月')
    expect(galleryMonthName(3, 'zh-CN', 'short')).toBe('3月')
    expect(galleryMonthName(12, 'en-US')).toBe('December')
    expect(galleryMonthName(3, 'en-US', 'short')).toBe('Mar')
    expect(galleryWeekdayLabels('en-US')).toHaveLength(7)
    expect(galleryWeekdayLabels('zh-CN')[0]).toBeTruthy()
    expect(gallerySelectedDay({ date_from: '2026-12-20', date_to: '2026-12-20' })).toBe('2026-12-20')
    expect(gallerySelectedDay({ date_from: '2026-12-20', date_to: '2026-12-21' })).toBe('')
    expect(gallerySelectedDay({})).toBe('')
    expect(gallerySelectedDay({ date_from: '2026-12-20' })).toBe('')
  })
})
