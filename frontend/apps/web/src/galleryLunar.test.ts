import { describe, expect, it } from 'vitest'
import {
  galleryDaySubLabel,
  galleryLunarDate,
  galleryLunarDayLabel,
  galleryLunarLeapDays,
  galleryLunarLeapMonth,
  galleryLunarMonthDays,
  galleryQingmingDay,
} from './galleryLunar'

describe('灵感库日历农历与传统节日', () => {
  it('内置农历数据覆盖 1900–2100 年，并正确计算 2000–2035 年春节', () => {
    const springFestivals: Array<[number, string]> = [
      [2000, '2000-02-05'], [2001, '2001-01-24'], [2002, '2002-02-12'], [2003, '2003-02-01'], [2004, '2004-01-22'],
      [2005, '2005-02-09'], [2006, '2006-01-29'], [2007, '2007-02-18'], [2008, '2008-02-07'], [2009, '2009-01-26'],
      [2010, '2010-02-14'], [2011, '2011-02-03'], [2012, '2012-01-23'], [2013, '2013-02-10'], [2014, '2014-01-31'],
      [2015, '2015-02-19'], [2016, '2016-02-08'], [2017, '2017-01-28'], [2018, '2018-02-16'], [2019, '2019-02-05'],
      [2020, '2020-01-25'], [2021, '2021-02-12'], [2022, '2022-02-01'], [2023, '2023-01-22'], [2024, '2024-02-10'],
      [2025, '2025-01-29'], [2026, '2026-02-17'], [2027, '2027-02-06'], [2028, '2028-01-26'], [2029, '2029-02-13'],
      [2030, '2030-02-03'], [2031, '2031-01-23'], [2032, '2032-02-11'], [2033, '2033-01-31'], [2034, '2034-02-19'],
      [2035, '2035-02-08'],
    ]
    for (const [year, day] of springFestivals) {
      const lunar = galleryLunarDate(day)
      expect(lunar, day).toMatchObject({ year, month: 1, day: 1, isLeap: false, festival: 'spring' })
    }
    // 1900-01-31 是农历 1900 年正月初一；基准日前与数据范围外不返回农历。
    expect(galleryLunarDate('1900-01-31')).toMatchObject({ year: 1900, month: 1, day: 1, festival: 'spring' })
    expect(galleryLunarDate('1900-01-30')).toBeNull()
    expect(galleryLunarDate('2101-01-01')).toBeNull()
    expect(galleryLunarDate('bad')).toBeNull()
  })

  it('2026 年传统节日按农历与节气正确命中', () => {
    const festivals: Array<[string, string]> = [
      ['2026-02-16', 'newYearEve'],
      ['2026-02-17', 'spring'],
      ['2026-03-03', 'lantern'],
      ['2026-03-20', 'dragonHead'],
      ['2026-04-05', 'qingming'],
      ['2026-06-19', 'dragonBoat'],
      ['2026-08-19', 'qixi'],
      ['2026-08-27', 'zhongyuan'],
      ['2026-09-25', 'midAutumn'],
      ['2026-10-18', 'chongyang'],
      ['2027-01-15', 'laba'],
      ['2027-01-30', 'xiaonian'],
      ['2027-02-05', 'newYearEve'],
      ['2027-02-06', 'spring'],
    ]
    for (const [day, festival] of festivals) {
      expect(galleryLunarDate(day)?.festival, day).toBe(festival)
      expect(galleryDaySubLabel(day), day).toEqual({ kind: 'festival', festival })
    }
  })

  it('普通日期只返回农历日，传统节日当天不再返回农历日', () => {
    expect(galleryLunarDate('2026-12-28')).toMatchObject({ year: 2026, month: 11, day: 20, isLeap: false })
    expect(galleryLunarDate('2026-12-28')?.festival).toBeUndefined()
    expect(galleryDaySubLabel('2026-12-28')).toEqual({ kind: 'lunar', day: 20 })
    expect(galleryDaySubLabel('2026-02-16')).toEqual({ kind: 'festival', festival: 'newYearEve' })
    expect(galleryDaySubLabel('2026-02-18')).toEqual({ kind: 'lunar', day: 2 })
    expect(galleryLunarDayLabel(1, 'zh-CN')).toBe('初一')
    expect(galleryLunarDayLabel(10, 'zh-CN')).toBe('初十')
    expect(galleryLunarDayLabel(15, 'zh-CN')).toBe('十五')
    expect(galleryLunarDayLabel(20, 'zh-CN')).toBe('二十')
    expect(galleryLunarDayLabel(21, 'zh-CN')).toBe('廿一')
    expect(galleryLunarDayLabel(29, 'zh-CN')).toBe('廿九')
    expect(galleryLunarDayLabel(30, 'zh-CN')).toBe('三十')
    expect(galleryLunarDayLabel(20, 'en-US')).toBe('Day 20')
  })

  it('闰月不命中传统节日，2025 年闰六月与 2026 年清明日期正确', () => {
    expect(galleryLunarLeapMonth(2025)).toBe(6)
    expect(galleryLunarLeapDays(2025)).toBe(29)
    expect(galleryLunarMonthDays(2025, 6)).toBe(30)
    expect(galleryLunarDate('2025-07-25')).toMatchObject({ year: 2025, month: 6, day: 1, isLeap: true })
    expect(galleryLunarDate('2025-07-25')?.festival).toBeUndefined()
    expect(galleryLunarDate('2025-07-24')).toMatchObject({ year: 2025, month: 6, day: 30, isLeap: false })
    for (const [year, day] of [[2024, 4], [2025, 4], [2026, 5], [2027, 5], [2028, 4], [2029, 4], [2030, 5]] as Array<[number, number]>) {
      expect(galleryQingmingDay(year), String(year)).toBe(day)
      expect(galleryLunarDate(`${year}-04-0${day}`)?.festival, String(year)).toBe('qingming')
    }
    // 与香港天文台历表核对的边界年份：1910/1943 为 4 月 6 日，2071 为 4 月 5 日，2100 为 4 月 5 日。
    expect(galleryQingmingDay(1910)).toBe(6)
    expect(galleryQingmingDay(1943)).toBe(6)
    expect(galleryQingmingDay(2071)).toBe(5)
    expect(galleryQingmingDay(2100)).toBe(5)
    expect(galleryLunarDate('2100-04-05')?.festival).toBe('qingming')
    expect(galleryLunarDate('2100-04-05')).toMatchObject({ month: 2, day: 26 })
    expect(galleryLunarDate('2071-04-05')).toMatchObject({ month: 3, day: 6 })
    expect(galleryLunarDate('1910-04-06')).toMatchObject({ month: 2, day: 27 })
    expect(galleryLunarDate('1943-04-06')).toMatchObject({ month: 3, day: 2 })
  })
})
