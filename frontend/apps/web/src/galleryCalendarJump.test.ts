import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开命名空间，用于锁定新增节日/跳转文案的中英文键一致。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

const FESTIVAL_KEYS = ['spring', 'lantern', 'dragonHead', 'qingming', 'dragonBoat', 'qixi', 'zhongyuan', 'midAutumn', 'chongyang', 'laba', 'xiaonian', 'newYearEve']

describe('灵感库日历农历与传统节日显示', () => {
  it('日期格统一使用农历日，传统节日分支提前返回且只渲染一个标签', () => {
    const calendar = source('./components/InspirationCalendarSearch.vue')
    expect(calendar).toContain("import { galleryDaySubLabel, galleryLunarDayLabel } from '../galleryLunar'")
    expect(calendar).toContain('function daySubLabel(day: string): string')
    expect(calendar).toContain("const sub = galleryDaySubLabel(day)")
    // 传统节日命中后直接返回节日名，不再回落到农历日；普通日期才调用农历日格式化。
    expect(calendar).toMatch(/if \(sub\.kind === 'festival'\) return t\(`gallery\.library\.festivals\.\$\{sub\.festival\}`\)\s+return galleryLunarDayLabel\(sub\.day, locale\.value\)/)
    expect(calendar).toContain('function daySubTitle(day: string): string')
    expect(calendar).toContain("if (sub.kind === 'festival') return t(`gallery.library.festivalNames.${sub.festival}`)")
    expect(calendar).toContain('function isFestivalDay(day: string): boolean')
    // 主日历日期格与跳转面板日期格都在日期数字下方渲染同一份农历/节日标签，节日加粗。
    expect(calendar).toContain('<span v-if="daySubLabel(day)" class="calendar-search-lunar" :class="{ \'is-festival\': isFestivalDay(day) }">{{ daySubLabel(day) }}</span>')
    expect(calendar).toContain('<small v-if="daySubLabel(day)" class="calendar-jump-lunar" :class="{ \'is-festival\': isFestivalDay(day) }">{{ daySubLabel(day) }}</small>')
    expect(calendar).toContain('function dayLabel(day: string): string')
    expect(calendar).toContain('const sub = daySubTitle(day)')
    expect(calendar).toContain(':aria-label="dayLabel(day)"')
    expect(calendar).toContain(':aria-label="panelDayLabel(day)"')
    // r42：每日预览已移除，6 周月份仍由 is-compact 标记并收紧字号；农历/节日标签继续保留。
    expect(calendar).toContain("'is-compact': calendarWeeks >= 6")
    expect(calendar).not.toContain('calendar-search-previews')
    expect(calendar).not.toContain('InspirationThumbnail')
    expect(calendar).toContain('.calendar-search-lunar')
    expect(calendar).toContain('.calendar-search-lunar.is-festival { color: var(--ink); font-weight: 600; }')
    expect(calendar).toContain('.calendar-search.is-compact .calendar-search-lunar { font-size: 7.5px;')
  })

  it('中英文节日名称、完整节日名与跳转面板文案键一致且齐全', () => {
    const zh = JSON.parse(source('./i18n/gallery.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('./i18n/gallery.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    const zhLibrary = zh.library as Record<string, unknown>
    const enLibrary = en.library as Record<string, unknown>
    for (const key of ['jumpTitle', 'jumpCurrent', 'yearButton', 'yearRange', 'previousYears', 'nextYears', 'chooseYear', 'chooseMonth', 'chooseDay', 'close', 'today']) {
      expect(zhLibrary[key], `zh ${key}`).toBeTruthy()
      expect(enLibrary[key], `en ${key}`).toBeTruthy()
    }
    for (const map of ['festivals', 'festivalNames']) {
      expect(Object.keys(zhLibrary[map] as object).sort(), `zh ${map}`).toEqual([...FESTIVAL_KEYS].sort())
      expect(Object.keys(enLibrary[map] as object).sort(), `en ${map}`).toEqual([...FESTIVAL_KEYS].sort())
      for (const key of FESTIVAL_KEYS) {
        expect((zhLibrary[map] as Record<string, string>)[key], `zh ${map}.${key}`).toBeTruthy()
        expect((enLibrary[map] as Record<string, string>)[key], `en ${map}.${key}`).toBeTruthy()
      }
    }
    expect((zhLibrary.festivals as Record<string, string>).spring).toBe('春节')
    expect((zhLibrary.festivals as Record<string, string>).newYearEve).toBe('除夕')
    expect((zhLibrary.festivalNames as Record<string, string>).xiaonian).toContain('腊月廿三')
    expect((enLibrary.festivals as Record<string, string>).spring).toBeTruthy()
  })
})

describe('点击年月跳转年/月/日面板', () => {
  it('年月标题是打开对话框的按钮，保留 h2、月份箭头与跳转面板，不再提供“全部日期”', () => {
    const calendar = source('./components/InspirationCalendarSearch.vue')
    expect(calendar).toContain('ref="monthTrigger"')
    expect(calendar).toContain('class="calendar-search-month-trigger"')
    expect(calendar).toContain(':aria-label="t(\'gallery.library.jumpCurrent\', { month: monthLabel })"')
    expect(calendar).toContain('aria-haspopup="dialog"')
    expect(calendar).toContain(':aria-expanded="jumpOpen"')
    expect(calendar).toContain('@click="openJump"')
    expect(calendar).toContain('<h2>')
    expect(calendar).toContain('t(\'gallery.library.previousMonth\')')
    expect(calendar).toContain('t(\'gallery.library.nextMonth\')')
    // r42 移除“全部日期”按钮与 clearDate；日期清空改由筛选重置等入口承担。
    expect(calendar).not.toContain('allDates')
    expect(calendar).not.toContain('calendar-search-all-dates')
    expect(calendar).not.toContain('function clearDate(')
    expect(calendar).toContain('<Teleport to="body">')
    expect(calendar).toContain('role="dialog"')
    expect(calendar).toContain('aria-modal="true"')
    expect(calendar).toContain(':aria-label="t(\'gallery.library.jumpTitle\')"')
    expect(calendar).toContain('ref="jumpPanel"')
    expect(calendar).toContain('v-if="jumpOpen"')
  })

  it('提供年、月、日三种选择视图与今天快捷入口', () => {
    const calendar = source('./components/InspirationCalendarSearch.vue')
    expect(calendar).toContain("jumpMode === 'day'")
    expect(calendar).toContain("jumpMode === 'month'")
    expect(calendar).toContain('v-else class="calendar-jump-grid is-years"')
    expect(calendar).toContain('v-else-if="jumpMode === \'month\'" class="calendar-jump-grid is-months"')
    expect(calendar).toContain('@click="showYearMode"')
    expect(calendar).toContain('@click="showMonthMode"')
    expect(calendar).toContain('@click="chooseJumpYear(year)"')
    expect(calendar).toContain('@click="chooseJumpMonth(month)"')
    expect(calendar).toContain('@click="selectJumpDay(day)"')
    expect(calendar).toContain('@click="jumpToday"')
    expect(calendar).toContain("t('gallery.library.chooseYear')")
    expect(calendar).toContain("t('gallery.library.chooseMonth')")
    expect(calendar).toContain("t('gallery.library.chooseDay')")
    expect(calendar).toContain("t('gallery.library.today')")
    expect(calendar).toContain('galleryMonthName(month, locale, \'short\')')
    expect(calendar).toContain('t(\'gallery.library.yearButton\', { year })')
  })

  it('按年或按月选择即时同步顶部月份，按天同时同步月份与日期筛选并关闭面板', () => {
    const calendar = source('./components/InspirationCalendarSearch.vue')
    expect(calendar).toContain('function yearPageFor(year: number): number')
    expect(calendar).toContain('const LAST_YEAR_PAGE = yearPageFor(2100)')
    expect(calendar).toContain('function chooseJumpYear(year: number): void')
    expect(calendar).toContain('const targetMonth = `${year}-${String(jumpMonth.value).padStart(2, \'0\')}`')
    expect(calendar).toContain("emit('update:month', targetMonth)")
    expect(calendar).toContain('clearDateOutsideJumpMonth(targetMonth)')
    expect(calendar).toContain("jumpMode.value = 'month'")
    expect(calendar).toContain('function chooseJumpMonth(month: number): void')
    expect(calendar).toContain("emit('update:month', jumpMonthKey.value)")
    expect(calendar).toContain('clearDateOutsideJumpMonth(jumpMonthKey.value)')
    expect(calendar).toContain("jumpMode.value = 'day'")
    expect(calendar).toContain('function selectJumpDay(day: string): void')
    expect(calendar).toContain('if (props.month !== jumpMonthKey.value) emit(\'update:month\', jumpMonthKey.value)')
    expect(calendar).toContain("emit('update:filters', { ...props.filters, date_from: day, date_to: day })")
    expect(calendar).toContain('function jumpToday(): void')
    expect(calendar).toContain('selectJumpDay(today.value)')
    // 跳转年/月时若原选中日期不在目标月份，清除旧日期筛选，避免新月份被旧筛选筛空。
    expect(calendar).toContain('function clearDateOutsideJumpMonth(monthKey: string): void')
    expect(calendar).toContain("if (selectedDate.value && selectedDate.value.slice(0, 7) !== monthKey)")
    // 年份范围限制在 1900–2100，与农历数据范围一致。
    expect(calendar).toContain('function shiftYearPage(delta: number): void')
    expect(calendar).toContain('if (next < 1900 || next > LAST_YEAR_PAGE) return')
    expect(calendar).toContain('year >= 1900 && year <= 2100')
    // 关闭：点击遮罩、关闭按钮、Escape；关闭后焦点回到年月按钮，并清理全局监听。
    expect(calendar).toContain('@click.self="closeJump()"')
    expect(calendar).toContain('@click="closeJump()"')
    expect(calendar).toContain("if (event.key === 'Escape')")
    expect(calendar).toContain("if (event.key === 'Tab' && jumpPanel.value)")
    expect(calendar).toContain("querySelectorAll<HTMLElement>('button:not([disabled])')")
    expect(calendar).toContain('window.addEventListener(\'keydown\', onJumpKeydown)')
    expect(calendar).toContain('window.addEventListener(\'resize\', positionJump)')
    expect(calendar).toContain('window.removeEventListener(\'keydown\', onJumpKeydown)')
    expect(calendar).toContain("nextTick(() => monthTrigger.value?.focus())")
    // 焦点进入面板，窄屏/底部空间不足时限制在视口内。
    expect(calendar).toContain('jumpPanel.value?.focus()')
    expect(calendar).toContain('Math.max(12, window.innerHeight - height - 12)')
    expect(calendar).toContain('max-height: calc(100dvh - 24px)')
  })
})
