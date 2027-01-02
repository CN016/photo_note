/**
 * 灵感库顶部日历检索使用的北京时间日期、月份切换与固定 6 周网格。
 * 灵感库的日期选择只回看已发生的内容：主日历展示完整月份，但未来日灰显禁用，
 * 最晚可选到北京时间今天；未来月与未来年不展示。
 * 月份始终使用 YYYY-MM / YYYY-MM-DD 字符串，避免设备时区改变日期归属。
 */

/** 以北京时间返回当天日期键，供“今天”高亮与默认浏览月份使用。 */
export function galleryChinaDay(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = (type: string) => parts.find(value => value.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** 从完整日期键取出浏览月份；无效输入回退到当前北京时间月份。 */
export function galleryMonthOf(day: string): string {
  return /^\d{4}-\d{2}/.test(day) ? day.slice(0, 7) : galleryChinaDay().slice(0, 7)
}

/** 返回月份首尾日期，供浏览汇总和热力图查询使用。 */
export function galleryMonthRange(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

/**
 * 灵感库日历汇总的查询范围：最多到今天，当前月不请求未来日期；过去月份返回完整自然月。
 * 未来月份或非法月份先收口到当前月，查询范围与界面展示始终一致。
 */
export function galleryMonthRangeUntil(month: string, today: string = galleryChinaDay()): { from: string; to: string } {
  const range = galleryMonthRange(galleryClampMonth(month, today))
  return { from: range.from, to: range.to > today ? today : range.to }
}

/**
 * 返回 6 行（42 格）的周一到周日网格数据；超出当月天数的格子返回空字符串。
 * 组件按实际周数（4～6 行）裁切并填满固定高度，避免 5 周月份底部留下整行空白；
 * 固定的是日历整体高度，不随月份跳动。
 */
export function galleryCalendarDays(month: string): string[] {
  const [year, monthNumber] = month.split('-').map(Number)
  const first = new Date(Date.UTC(year!, monthNumber! - 1, 1))
  const offset = (first.getUTCDay() + 6) % 7
  const dayCount = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate()
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - offset + 1
    return day >= 1 && day <= dayCount ? `${month}-${String(day).padStart(2, '0')}` : ''
  })
}

/**
 * 返回与 galleryCalendarDays 同位置结构的日期网格，并把今天之后的日期置为空字符串。
 * 保留未来日期原本占用的格子，因此当月周数、固定高度和星期对齐都不会因当天位置变化而跳动。
 */
export function galleryCalendarDaysUntil(month: string, today: string = galleryChinaDay()): string[] {
  return galleryCalendarDays(month).map(day => (day && day <= today ? day : ''))
}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** 当前允许浏览的最晚月份，即北京时间今天所在月。 */
export function galleryMaxMonth(today: string = galleryChinaDay()): string {
  return today.slice(0, 7)
}

/** 月份键是否为合法 YYYY-MM 且不晚于今天所在月。 */
export function galleryMonthAllowed(month: string, today: string = galleryChinaDay()): boolean {
  return MONTH_KEY.test(month) && month <= galleryMaxMonth(today)
}

/** 将合法且不晚于今天的月份原样返回；未来月份或非法值回落到今天所在月，供快照恢复和迟到状态收口。 */
export function galleryClampMonth(month: string, today: string = galleryChinaDay()): string {
  return galleryMonthAllowed(month, today) ? month : galleryMaxMonth(today)
}

/** 日期键是否为合法 YYYY-MM-DD 且不晚于北京时间今天；未来日不可选择。 */
export function galleryDayAllowed(day: string, today: string = galleryChinaDay()): boolean {
  if (!DAY_KEY.test(day) || day > today) return false
  // 正则只校验月日范围；再用 UTC 回读排除 2 月 30 日、非闰年 2 月 29 日等不存在的日期。
  const [year, month, date] = day.split('-').map(Number)
  const parsed = new Date(Date.UTC(year!, month! - 1, date!))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month! - 1 && parsed.getUTCDate() === date
}

/** 年份是否处于农历数据范围 1900 年至今天所在年之间；跳转面板不能进入未来年份。 */
export function galleryYearAllowed(year: number, today: string = galleryChinaDay()): boolean {
  return Number.isInteger(year) && year >= 1900 && year <= Number(today.slice(0, 4))
}

/**
 * 当前月份实际占用的周数（4～6 行），用于让日期网格铺满固定高度。
 * 以最后一个有效日期所在行计算，避免 5 周月份继续占用第 6 行。
 */
export function galleryCalendarWeekCount(month: string): number {
  const days = galleryCalendarDays(month)
  const lastFilled = days.reduce((last, day, index) => (day ? index : last), -1)
  return Math.max(4, Math.ceil((lastFilled + 1) / 7))
}

/** 前后切换月份，跨年时自动进位/退位。 */
export function shiftGalleryMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  return new Date(Date.UTC(year!, monthNumber! - 1 + delta, 1)).toISOString().slice(0, 7)
}

/** 按当前语言格式化月份标题。 */
export function galleryMonthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
}

/** 跳转面板使用的月份按钮/月份格名称：中文为“12月”，其他语言按 Intl 的 long/short 月份名。 */
export function galleryMonthName(month: number, locale: string, style: 'long' | 'short' = 'long'): string {
  if (locale.toLowerCase().startsWith('zh')) return `${month}月`
  return new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, month - 1, 1)))
}

/** 周一到周日标签，与日历网格保持一致。 */
export function galleryWeekdayLabels(locale: string): string[] {
  return Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5 + index))))
}

/** 只有起止日期相同且均存在时才视为选中某一天；日历与其他检索条件同时生效。 */
export function gallerySelectedDay(filters: { date_from?: string; date_to?: string }): string {
  return filters.date_from && filters.date_from === filters.date_to ? filters.date_from : ''
}
