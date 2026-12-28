/**
 * 灵感库日历的农历日期与传统节日计算。
 *
 * 使用内置 1900–2100 年标准农历数据表（每年压缩为十六进制位），不依赖系统 ICU 或网络；
 * 这样不同浏览器、Android WebView 与测试环境的农历结果一致。已知系统 ICU 农历数据在部分年份
 * （例如 2027、2030 年春节）与权威历法不一致，因此不作为数据来源。
 *
 * 节日规则：春节、元宵节、龙抬头、清明节、端午节、七夕节、中元节、中秋节、重阳节、
 * 腊八节、小年（北方腊月廿三）、除夕；清明节按公历 4 月 4～6 日计算，其余按农历月日。
 * 传统节日当天只返回节日，不再返回农历日；闰月不匹配传统节日（清明节除外）。
 */

/** 1900–2100 年农历数据：低 4 位闰月月份（0 为无闰月），0x10000 位闰月大小，其余位为 12 个月大小（1 为 30 天）。 */
const LUNAR_INFO: readonly number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900–1909
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910–1919
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920–1929
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930–1939
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940–1949
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950–1959
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960–1969
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970–1979
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980–1989
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990–1999
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000–2009
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010–2019
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020–2029
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030–2039
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040–2049
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050–2059
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060–2069
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070–2079
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080–2089
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090–2099
  0x0d520, // 2100
]

export type GalleryFestivalKey =
  | 'spring'
  | 'lantern'
  | 'dragonHead'
  | 'qingming'
  | 'dragonBoat'
  | 'qixi'
  | 'zhongyuan'
  | 'midAutumn'
  | 'chongyang'
  | 'laba'
  | 'xiaonian'
  | 'newYearEve'

export interface GalleryLunarDate {
  /** 农历年份（以正月初一为界，与公历年份不同）。 */
  year: number
  /** 农历月份 1–12。 */
  month: number
  /** 农历日 1–30。 */
  day: number
  /** 是否闰月。 */
  isLeap: boolean
  /** 当天传统节日；有值时组件只显示节日，不再显示农历日。 */
  festival?: GalleryFestivalKey
}

/** 日期下方的展示类型：传统节日优先，普通日期显示农历日。 */
export type GalleryDaySubLabel =
  | { kind: 'festival'; festival: GalleryFestivalKey }
  | { kind: 'lunar'; day: number }

const MIN_YEAR = 1900
const MAX_YEAR = 2100
const DAY_MS = 86_400_000
/** 1900-01-31 为农历 1900 年正月初一，作为公历转农历的基准日。 */
const LUNAR_BASE_UTC = Date.UTC(1900, 0, 31)

/** 春节、元宵、龙抬头、端午、七夕、中元、中秋、重阳、腊八、小年的农历月日（闰月不命中）。 */
const LUNAR_FESTIVALS: Readonly<Record<string, GalleryFestivalKey>> = {
  '1-1': 'spring',
  '1-15': 'lantern',
  '2-2': 'dragonHead',
  '5-5': 'dragonBoat',
  '7-7': 'qixi',
  '7-15': 'zhongyuan',
  '8-15': 'midAutumn',
  '9-9': 'chongyang',
  '12-8': 'laba',
  '12-23': 'xiaonian',
}

/** 农历日中文名称：初一至三十；英文等语言由 galleryLunarDayLabel 生成 “Day N”。 */
const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

function yearInfo(year: number): number {
  return LUNAR_INFO[year - MIN_YEAR] ?? 0
}

/** 指定农历年的闰月月份；0 表示无闰月。 */
export function galleryLunarLeapMonth(year: number): number {
  if (year < MIN_YEAR || year > MAX_YEAR) return 0
  return yearInfo(year) & 0xf
}

/** 指定农历年闰月的天数（29 或 30）；无闰月返回 0。 */
export function galleryLunarLeapDays(year: number): number {
  if (!galleryLunarLeapMonth(year)) return 0
  return (yearInfo(year) & 0x10000) ? 30 : 29
}

/** 指定农历年某月的天数（29 或 30），不含闰月。 */
export function galleryLunarMonthDays(year: number, month: number): number {
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12) return 0
  return (yearInfo(year) & (0x10000 >> month)) ? 30 : 29
}

/** 指定农历年的总天数：12 个农历月加闰月。 */
function lunarYearDays(year: number): number {
  let total = 348
  for (let bit = 0x8000; bit > 0x8; bit >>= 1) {
    if (yearInfo(year) & bit) total += 1
  }
  return total + galleryLunarLeapDays(year)
}

/**
 * 清明所在公历日（4 月 4～6 日）：采用 20 世纪与 21 世纪常用的经验公式。
 * 已覆盖 1900–2100 年；1900–2099 年按公式计算，2100 年按香港天文台历表修正为 4 月 5 日。
 * 不参与农历月日匹配，闰年规则只影响 2 月，不影响本公式。
 */
export function galleryQingmingDay(year: number): number {
  if (year === 2100) return 5
  const shortYear = year % 100
  const constant = year >= 2000 ? 4.81 : 5.59
  return Math.floor(shortYear * 0.2422 + constant) - Math.floor(shortYear / 4)
}

/** 从公历日期键 YYYY-MM-DD（按北京时间自然日）查找当天农历；超出 1900–2100 年或基准日前返回 null。 */
export function galleryLunarDate(day: string): GalleryLunarDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || date < 1 || date > 31) return null
  const target = Date.UTC(year, month - 1, date)
  if (Number.isNaN(target)) return null
  let offset = Math.floor((target - LUNAR_BASE_UTC) / DAY_MS)
  if (offset < 0) return null

  // 逐农历年扣减天数，定位目标日期所在的农历年；offset 为年内偏移（0 表示正月初一）。
  let lunarYear = MIN_YEAR
  let yearDays = 0
  for (; lunarYear <= MAX_YEAR && offset > 0; lunarYear++) {
    yearDays = lunarYearDays(lunarYear)
    offset -= yearDays
  }
  if (offset < 0) {
    offset += yearDays
    lunarYear -= 1
  }

  // 逐月扣减；遇到闰月先走闰月、再进入下一农历月，保持 isLeap 与月份一一对应。
  const leapMonth = galleryLunarLeapMonth(lunarYear)
  let isLeap = false
  let lunarMonth = 1
  let monthDays = 0
  for (; lunarMonth <= 12 && offset > 0; lunarMonth++) {
    if (leapMonth > 0 && lunarMonth === leapMonth + 1 && !isLeap) {
      lunarMonth -= 1
      isLeap = true
      monthDays = galleryLunarLeapDays(lunarYear)
    } else {
      monthDays = galleryLunarMonthDays(lunarYear, lunarMonth)
    }
    if (isLeap && lunarMonth === leapMonth + 1) isLeap = false
    offset -= monthDays
  }
  if (offset === 0 && leapMonth > 0 && lunarMonth === leapMonth + 1) {
    if (isLeap) {
      isLeap = false
    } else {
      isLeap = true
      lunarMonth -= 1
    }
  }
  if (offset < 0) {
    offset += monthDays
    lunarMonth -= 1
  }
  const lunarDay = offset + 1
  const lunarDate: GalleryLunarDate = { year: lunarYear, month: lunarMonth, day: lunarDay, isLeap }

  const lunarFestival = !isLeap ? LUNAR_FESTIVALS[`${lunarMonth}-${lunarDay}`] : undefined
  if (lunarFestival) {
    lunarDate.festival = lunarFestival
  } else if (!isLeap && lunarMonth === 12 && lunarDay === galleryLunarMonthDays(lunarYear, 12) && galleryLunarLeapMonth(lunarYear) !== 12) {
    // 腊月最后一天为除夕；大小月由数据表决定（腊月廿九或三十）。若存在闰腊月则不提前判除夕。
    lunarDate.festival = 'newYearEve'
  } else if (month === 4 && date === galleryQingmingDay(year)) {
    lunarDate.festival = 'qingming'
  }
  return lunarDate
}

/** 返回日期下方应显示的内容：传统节日优先，否则农历日；超出农历数据范围返回 null。 */
export function galleryDaySubLabel(day: string): GalleryDaySubLabel | null {
  const lunar = galleryLunarDate(day)
  if (!lunar) return null
  return lunar.festival ? { kind: 'festival', festival: lunar.festival } : { kind: 'lunar', day: lunar.day }
}

/** 农历日名称：中文为初一至三十，其他语言为 “Day N”，与年月/星期标签一样属于日期格式化。 */
export function galleryLunarDayLabel(day: number, locale: string): string {
  if (locale.toLowerCase().startsWith('zh')) return LUNAR_DAY_NAMES[day - 1] || ''
  return `Day ${day}`
}
