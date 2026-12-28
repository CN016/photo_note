import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 按花括号配平取出 `@media (...)` 块内容，避免断言依赖整段 CSS 的排版。 */
function mediaBlock(text: string, query: string): string {
  const marker = `@media (${query})`
  const start = text.indexOf(marker)
  expect(start, `缺少 ${marker}`).toBeGreaterThan(-1)
  const open = text.indexOf('{', start)
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw new Error(`${marker} 缺少闭合花括号`)
}

const calendar = source('./components/InspirationCalendarSearch.vue')
const styleStart = calendar.indexOf('<style scoped>')
const baseStyle = calendar.slice(styleStart, calendar.indexOf('@media', styleStart))

describe('r47 日历左右滑动翻月', () => {
  it('主日历绑定单指横滑事件，翻月复用 chooseMonth 的边界与未来月份保护', () => {
    expect(calendar).toContain('@click.capture="onCalendarClickCapture"')
    expect(calendar).toContain('@touchstart="beginCalendarSwipe"')
    expect(calendar).toContain('@touchmove="moveCalendarSwipe"')
    expect(calendar).toContain('@touchend="endCalendarSwipe"')
    expect(calendar).toContain('@touchcancel="cancelCalendarSwipe"')
    expect(calendar).toContain('function beginCalendarSwipe(event: TouchEvent): void')
    expect(calendar).toContain('function moveCalendarSwipe(event: TouchEvent): void')
    expect(calendar).toContain('function endCalendarSwipe(event: TouchEvent): void')
    expect(calendar).toContain('function cancelCalendarSwipe(): void')
    // 不新增独立月份状态，左右滑与左右箭头走同一入口：当前月不能再进入未来月，首尾不循环。
    expect(calendar).toContain('if (delta > 0 && !canNextMonth.value) return')
    expect(calendar).toContain('const target = galleryClampMonth(shiftGalleryMonth(effectiveMonth.value, delta), today.value)')
    expect(calendar).toContain('if (target !== effectiveMonth.value) emit(\'update:month\', target)')
    // 左滑看下个月、右滑看上个月。
    expect(calendar).toContain('chooseMonth(dx < 0 ? 1 : -1)')
    expect(calendar).toContain('const CALENDAR_SWIPE_DISTANCE = 44')
    // 日历自己处理横滑，纵向仍交给页面滚动，避免浏览器把横滑识别成页面横移或返回手势。
    expect(baseStyle).toContain('touch-action: pan-y;')
  })

  it('只响应日期网格的单指横滑：标题箭头不参与，多指/纵向/touchcancel 中止，横滑后拦截一次误触 click', () => {
    const begin = calendar.slice(calendar.indexOf('function beginCalendarSwipe'), calendar.indexOf('function moveCalendarSwipe'))
    expect(begin).toContain('if (jumpOpen.value || event.touches.length !== 1) return')
    expect(begin).toContain("target.closest('.calendar-search-heading, .calendar-search-status')")
    expect(begin).toContain('axis: null')

    const move = calendar.slice(calendar.indexOf('function moveCalendarSwipe'), calendar.indexOf('function endCalendarSwipe'))
    expect(move).toContain("gesture.axis = 'y'")
    expect(move).toContain("gesture.axis = 'x'")
    expect(move).toContain('if (event.touches.length !== 1) { calendarSwipeGesture = null; return }')
    expect(move).toContain('if (event.cancelable) event.preventDefault()')
    expect(move).toContain('if (Math.abs(dx) > 10) suppressCalendarClick()')

    const end = calendar.slice(calendar.indexOf('function endCalendarSwipe'), calendar.indexOf('function cancelCalendarSwipe'))
    expect(end).toContain('if (Math.abs(dx) < CALENDAR_SWIPE_DISTANCE || Math.abs(dx) <= Math.abs(dy) * 1.4) return')
    expect(end).toContain('suppressCalendarClick()')
    expect(end).toContain('chooseMonth(dx < 0 ? 1 : -1)')

    const capture = calendar.slice(calendar.indexOf('function onCalendarClickCapture'), calendar.indexOf('/** 以 1900 为起点'))
    expect(capture).toContain('if (!calendarSwipeSuppressClick) return')
    expect(capture).toContain('event.preventDefault()')
    expect(capture).toContain('event.stopPropagation()')
    // 捕获阶段的 click 只被吞掉一次；定时结束或定时器清理后恢复正常点选。
    expect(calendar).toContain('if (calendarSwipeClickTimer !== undefined) window.clearTimeout(calendarSwipeClickTimer)')
  })
})

describe('r47 日历左右留白与字号居中', () => {
  it('移动端卡片不再向两侧借位，361～700 增加 6px 外边距，≤360 使用内容全宽', () => {
    expect(calendar).not.toContain('width: calc(100% + 12px);')
    expect(calendar).not.toContain('margin: 0 -6px 4px;')
    expect(baseStyle).toContain('padding: 8px 10px;')
    const mobile = mediaBlock(calendar, 'max-width: 700px')
    expect(mobile).toContain('.calendar-search { width: calc(100% - 12px); margin: 0 6px 4px; }')
    expect(mobile).not.toContain('padding: 8px 6px;')
    const tiny = mediaBlock(calendar, 'max-width: 360px')
    expect(tiny).toContain('.calendar-search { width: 100%; margin: 0 0 4px; padding: 8px 6px; }')
  })

  it('主日历日期/农历列内居中并放大字号，数量徽标更靠近日期；4 位徽标与窄屏档保留收紧', () => {
    expect(baseStyle).toContain('.calendar-search-day-content { display: flex; min-width: 0; grid-column: 1; grid-row: 1; flex-direction: column; align-items: center; justify-content: center; gap: 1px; }')
    expect(baseStyle).toContain('.calendar-search-day-head strong { color: var(--ink); font-size: 13px;')
    expect(baseStyle).toContain('.calendar-search-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 9.5px;')
    expect(baseStyle).toMatch(/\.calendar-search-day-count \{[^}]*font-size: 10\.5px;/)
    expect(baseStyle).toContain('.calendar-search-day { display: grid; min-width: 0; height: 100%; min-height: 0; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: minmax(0, 1fr); column-gap: 2px; align-items: center; padding: 1px 3px;')
    // 4 位徽标维持较小字号，避免放大后的农历被挤掉。
    expect(baseStyle).toContain('.calendar-search-day-count.is-wide { padding: 0 2px; font-size: 8px; line-height: 1.15; }')
    const mobile = mediaBlock(calendar, 'max-width: 700px')
    expect(mobile).toContain('.calendar-search.is-compact .calendar-search-day-head strong { font-size: 12.5px;')
    expect(mobile).toContain('.calendar-search.is-compact .calendar-search-lunar { font-size: 9px;')
    expect(mobile).toContain('.calendar-search.is-compact .calendar-search-day-count { font-size: 10px;')
    const narrow = mediaBlock(calendar, 'max-width: 420px')
    expect(narrow).toContain('.calendar-search.is-compact .calendar-search-day-head strong { font-size: 12px;')
    expect(narrow).toContain('.calendar-search.is-compact .calendar-search-lunar { font-size: 8.5px;')
    expect(narrow).toContain('.calendar-search.is-compact .calendar-search-day-count { padding: 0 2px; font-size: 9.5px;')
    expect(narrow).toContain('.calendar-search.is-compact .calendar-search-day-count.is-wide { padding: 0 1px; font-size: 7.5px;')
    const tiny = mediaBlock(calendar, 'max-width: 360px')
    expect(tiny).toContain('.calendar-search.is-compact .calendar-search-day-head strong { font-size: 11.5px; }')
    expect(tiny).toContain('.calendar-search.is-compact .calendar-search-lunar { font-size: 8px; }')
    expect(tiny).toContain('.calendar-search.is-compact .calendar-search-day-count { padding: 0 1px; font-size: 9px; }')
    expect(tiny).toContain('.calendar-search.is-compact .calendar-search-day-count.is-wide { font-size: 7px; }')
    // 桌面日期格较宽：日期/农历与数量作为整体居中，徽标紧跟文字。
    const desktop = mediaBlock(calendar, 'min-width: 701px')
    expect(desktop).toContain('.calendar-search-day { grid-template-columns: auto auto; justify-content: center; padding: 2px 6px; border-radius: 10px; }')
    expect(desktop).toContain('.calendar-search-day-count { padding: 0 4px; margin-left: 4px; font-size: 11.5px; line-height: 1.4; }')
  })

  it('跳转面板同步放大与居中，保留选中态、4 位收紧与窄屏档', () => {
    const jump = calendar.slice(calendar.indexOf('.calendar-jump-day-view'))
    expect(jump).toContain('.calendar-jump-day { display: grid; min-width: 0; height: 42px; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: minmax(0, 1fr); column-gap: 2px; align-items: center; padding: 2px 2px;')
    expect(jump).toContain('.calendar-jump-day-content { display: flex; min-width: 0; grid-column: 1; grid-row: 1; flex-direction: column; align-items: center;')
    expect(jump).toContain('.calendar-jump-day strong { color: var(--ink); font-size: 14px;')
    expect(jump).toContain('.calendar-jump-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 9.5px;')
    expect(jump).toContain('font-size: 10px;')
    expect(jump).toContain('.calendar-jump-day-count.is-wide { padding: 0 1px; font-size: 8px; }')
    expect(jump).toContain('.calendar-jump-day.selected .calendar-jump-day-count { background: color-mix(in srgb, var(--on-accent) 22%, transparent); color: var(--on-accent); }')
    const narrow = mediaBlock(calendar, 'max-width: 380px')
    expect(narrow).toContain('.calendar-jump-day strong { font-size: 13px; }')
    expect(narrow).toContain('.calendar-jump-lunar { font-size: 8px; }')
    expect(narrow).toContain('.calendar-jump-day-count { padding: 0 1px; border-radius: 4px; font-size: 9px; line-height: 1.15; }')
    expect(narrow).toContain('.calendar-jump-day-count.is-wide { font-size: 6.5px; }')
  })
})
