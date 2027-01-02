import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createGallerySearchState, inspirationRequestOptions } from './gallerySearch'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开语言 JSON 的叶子键，用于确认 r42 新增/删除文案后中英文仍完全同键。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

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

/** 按花括号配平取出某条 CSS 规则（首个匹配）的声明内容。 */
function cssRule(text: string, selector: string): string {
  const marker = `${selector} {`
  const start = text.indexOf(marker)
  expect(start, `缺少 ${selector} 规则`).toBeGreaterThan(-1)
  const open = text.indexOf('{', start)
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw new Error(`${selector} 缺少闭合花括号`)
}

/** 找到含指定 class 的 `<span>` 元素起止下标（按 span 嵌套深度配平），用于确认数量徽标在日期内容之外。 */
function spanRange(text: string, className: string): { start: number; end: number } {
  const classIndex = text.indexOf(`class="${className}"`)
  expect(classIndex, `缺少 .${className}`).toBeGreaterThan(-1)
  const start = text.lastIndexOf('<span', classIndex)
  let depth = 0
  const tags = /<\/?span\b[^>]*>/g
  tags.lastIndex = start
  for (let match = tags.exec(text); match; match = tags.exec(text)) {
    depth += match[0].startsWith('</') ? -1 : 1
    if (depth === 0) return { start, end: match.index + match[0].length }
  }
  throw new Error(`.${className} 缺少闭合标签`)
}

/** 从起始标记截取到下一个已知标记，避免依赖源码换行符（工作区可能是 CRLF）。 */
function sliceBetween(text: string, from: string, to: string): string {
  const start = text.indexOf(from)
  expect(start, `缺少 ${from}`).toBeGreaterThan(-1)
  const end = text.indexOf(to, start)
  expect(end, `缺少 ${to}`).toBeGreaterThan(start)
  return text.slice(start, end)
}

/** 取出首页 <GallerySearchPanel ... /> 的完整开标签；r43 的 :show-clear 表达式内含 `>`，不能用 `[^>]*` 截断。 */
function pageSearchPanelTag(text: string): string {
  const start = text.indexOf('<GallerySearchPanel')
  expect(start, '首页缺少 <GallerySearchPanel').toBeGreaterThan(-1)
  const end = text.indexOf('/>', start)
  expect(end, '<GallerySearchPanel 缺少自闭合结尾').toBeGreaterThan(start)
  return text.slice(start, end + 2)
}

/** 取出行内所有年/月标题按钮的完整标签，用于确认箭头图标与文字仍处于同一按钮内。 */
function jumpTitleButtons(text: string): string[] {
  return [...text.matchAll(/<button type="button" class="calendar-jump-title-button"[^>]*>[\s\S]*?<\/button>/g)].map(match => match[0])
}

const calendar = source('./components/InspirationCalendarSearch.vue')
const panel = source('./components/GallerySearchPanel.vue')
const page = source('./views/GalleryPage.vue')
const picker = source('./projects/views/ProjectInspirationPicker.vue')
const refined = source('./refined-ui.css')
const styles = source('./style.css')
const zh = JSON.parse(source('./i18n/gallery.zh-CN.json')) as Record<string, unknown>
const en = JSON.parse(source('./i18n/gallery.en-US.json')) as Record<string, unknown>

describe('日历：标题居中、数量右侧布局与紧凑字号', () => {
  it('年月标题居中，移除“全部日期”、clearDate 与旧的移动端 44px 左侧留白，跳转与前后月/今日仍保留', () => {
    const styleStart = calendar.indexOf('<style scoped>')
    const baseStyle = calendar.slice(styleStart, calendar.indexOf('@media', styleStart))
    const headingRule = baseStyle.slice(baseStyle.indexOf('.calendar-search-heading {'), baseStyle.indexOf('.calendar-search-month {'))
    expect(headingRule).toContain('justify-content: center;')
    expect(headingRule).not.toContain('justify-content: space-between;')
    expect(calendar).not.toContain('allDates')
    expect(calendar).not.toContain('calendar-search-all-dates')
    expect(calendar).not.toContain('function clearDate(')
    // 跳转面板、前后月、今日与按天筛选等既有能力保持不变。
    expect(calendar).toContain('ref="monthTrigger"')
    expect(calendar).toContain('function chooseMonth(delta: number): void')
    expect(calendar).toContain('function selectJumpDay(day: string): void')
    expect(calendar).toContain('function jumpToday(): void')
    expect(calendar).toContain("t('gallery.library.previousMonth')")
    expect(calendar).toContain("t('gallery.library.nextMonth')")
    expect(calendar).toContain("t('gallery.library.today')")
    expect(calendar).toContain('function clearDateOutsideJumpMonth(monthKey: string): void')
    // 移动端不再为悬浮菜单给日历标题预留 44px，标题改为整体居中。
    expect(styles).not.toContain('#app:has(.mobile-list-menu-trigger) .calendar-search-heading')
    expect(styles).not.toContain('padding-left: 44px;')
    expect(calendar).toContain('.calendar-search-heading { display: flex; flex: 0 0 var(--calendar-heading); align-items: center; justify-content: center;')
  })

  it('每日存图数量是日期内容之后独立的 <small>，不占用左侧日期与农历行', () => {
    const dayStart = calendar.indexOf('class="calendar-search-day"')
    expect(dayStart).toBeGreaterThan(-1)
    const dayCell = calendar.slice(dayStart, calendar.indexOf('</button>', dayStart))
    const content = spanRange(dayCell, 'calendar-search-day-content')
    const dayContent = dayCell.slice(content.start, content.end)
    const head = spanRange(dayCell, 'calendar-search-day-head')
    const dayHead = dayCell.slice(head.start, head.end)
    // 日期行只保留日期数字；数量徽标不再嵌在 day-head 内。
    expect(dayHead).toContain('<strong>{{ Number(day.slice(-2)) }}</strong>')
    expect(dayHead).not.toContain('<small')
    expect(dayHead).not.toContain('dayCount')
    // 日期内容仍包含农历/节日标签，但不包含数量徽标。
    expect(dayContent).toContain('class="calendar-search-lunar"')
    expect(dayContent).not.toContain('calendar-search-day-count')
    // 数量徽标自身是独立元素，源码位置在日期内容闭合之后。
    expect(dayCell).toContain('<small v-if="dayStoredCount(day, page.key)" class="calendar-search-day-count" :class="{ \'is-wide\': dayStoredCount(day, page.key) >= 1000 }">{{ badgeNumber(dayStoredCount(day, page.key)) }}</small>')
    expect(dayCell.indexOf('class="calendar-search-day-count"')).toBeGreaterThan(content.end)
  })

  it('日期格为两列单行 Grid：左列日期与农历上下排列，右列数量徽标垂直居中', () => {
    const styleStart = calendar.indexOf('<style scoped>')
    const baseStyle = calendar.slice(styleStart, calendar.indexOf('@media', styleStart))
    const dayRule = baseStyle.slice(baseStyle.indexOf('.calendar-search-day {'), baseStyle.indexOf('.calendar-search-day:hover'))
    expect(dayRule).toContain('display: grid;')
    expect(dayRule).toContain('grid-template-columns: minmax(0, 1fr) auto;')
    expect(dayRule).toContain('grid-template-rows: minmax(0, 1fr);')
    expect(dayRule).toContain('column-gap: 2px;')
    expect(dayRule).toContain('align-items: center;')
    const countRule = baseStyle.slice(baseStyle.indexOf('.calendar-search-day-count {'), baseStyle.indexOf('.calendar-search-day.selected .calendar-search-day-count'))
    expect(countRule).toContain('grid-column: 2;')
    expect(countRule).toContain('grid-row: 1;')
    expect(countRule).toContain('align-self: center;')
    expect(countRule).toContain('justify-self: end;')
    // 日期与农历/节日位于左列，与右侧数量处于同一行带。
    const contentRule = baseStyle.slice(baseStyle.indexOf('.calendar-search-day-content {'), baseStyle.indexOf('.calendar-search-day-head {'))
    expect(contentRule).toContain('grid-column: 1;')
    expect(contentRule).toContain('grid-row: 1;')
    expect(contentRule).toContain('justify-content: center;')
  })

  it('r73 字号与拍摄策划日历一致：移动端 10.5/7/8px，6 周收紧为 10/6.5/7.5px；桌面 12/8.5/9.5px', () => {
    const styleStart = calendar.indexOf('<style scoped>')
    const baseStyle = calendar.slice(styleStart, calendar.indexOf('@media', styleStart))
    const mobile = mediaBlock(calendar, 'max-width: 700px')
    const desktop = mediaBlock(calendar, 'min-width: 701px')
    // 移动端基础（非 media）字号。
    expect(baseStyle).toContain('.calendar-search-day-head strong { color: var(--ink); font-size: 10.5px;')
    expect(baseStyle).toContain('.calendar-search-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 7px;')
    expect(baseStyle).toMatch(/\.calendar-search-day-count \{[^}]*font-size: 8px;/)
    // 移动端 6 周（is-compact）收紧。
    expect(mobile).toContain('.calendar-search-page.is-compact .calendar-search-day { padding: 0 4px; }')
    expect(mobile).toContain('.calendar-search-page.is-compact .calendar-search-day-head strong { font-size: 10px;')
    expect(mobile).toContain('.calendar-search-page.is-compact .calendar-search-lunar { font-size: 6.5px;')
    expect(mobile).toContain('.calendar-search-page.is-compact .calendar-search-day-count { font-size: 7.5px;')
    // 桌面端基础字号。
    expect(desktop).toContain('.calendar-search-day-head strong { font-size: 12px; }')
    expect(desktop).toContain('.calendar-search-lunar { font-size: 8.5px; line-height: 1.05; }')
    expect(desktop).toContain('.calendar-search-day-count { padding: 0 3px; margin-left: 4px; font-size: 9.5px; line-height: 1.1; }')
    // 桌面日期格把日期/农历与数量作为一个整体居中，徽标紧跟文字。
    expect(desktop).toContain('.calendar-search-day { grid-template-columns: auto auto; justify-content: center; padding: 2px 5px; border-radius: 9px; }')
    // 桌面端 6 周同样收紧。
    expect(desktop).toContain('.calendar-search-page.is-compact .calendar-search-day { padding: 1px 5px; }')
    expect(desktop).toContain('.calendar-search-page.is-compact .calendar-search-day-head strong { font-size: 11px;')
    expect(desktop).toContain('.calendar-search-page.is-compact .calendar-search-lunar { font-size: 8px;')
    expect(desktop).toContain('.calendar-search-page.is-compact .calendar-search-day-count { font-size: 9px;')
  })

  it('日历按实际周数计算高度，与拍摄策划日历共用 24/14/28px 移动与 28/16/34px 桌面尺寸', () => {
    const styleStart = calendar.indexOf('<style scoped>')
    const baseStyle = calendar.slice(styleStart, calendar.indexOf('@media', styleStart))
    const desktop = mediaBlock(calendar, 'min-width: 701px')
    expect(baseStyle).toContain('--calendar-heading: 24px;')
    expect(baseStyle).toContain('--calendar-week: 14px;')
    expect(baseStyle).toContain('--calendar-row: 28px;')
    expect(baseStyle).toContain('--calendar-pad-y: 6px;')
    expect(baseStyle).toContain('--calendar-pad-x: 8px;')
    expect(baseStyle).toContain('height: calc(var(--calendar-heading) + var(--calendar-week) + var(--calendar-row) * var(--calendar-weeks, 6) + var(--calendar-pad-y) * 2 + 4px);')
    expect(baseStyle).toContain('min-height: 0;')
    expect(desktop).toContain('--calendar-heading: 28px;')
    expect(desktop).toContain('--calendar-week: 16px;')
    expect(desktop).toContain('--calendar-row: 34px;')
    expect(desktop).toContain('--calendar-pad-y: 8px;')
    expect(desktop).toContain('--calendar-pad-x: 12px;')
    expect(calendar).toContain(":style=\"{ '--calendar-weeks': calendarWeeks }\"")
    // 6 周是 is-compact 的唯一来源；根节点保留当前月状态，r48 每个月份页各带一份 is-compact 供 5/6 周并行渲染。
    expect(calendar).toContain(":class=\"{ 'is-loading': loading, 'is-compact': calendarWeeks >= 6 }\"")
    expect(calendar.match(/'is-compact':/g) ?? []).toHaveLength(2)
    expect(calendar).toContain(":class=\"{ 'is-compact': page.compact, 'is-current': page.key === effectiveMonth }\"")
    expect(calendar).toContain('const calendarWeeks = computed(() => galleryCalendarWeekCount(effectiveMonth.value))')
    // 桌面每日预览已整体移除：不再有缩略图、紧凑视口 hook、compact 标志和预览容器样式。
    expect(calendar).not.toContain('previews')
    expect(calendar).not.toContain('InspirationThumbnail')
    expect(calendar).not.toContain('useCompactViewport')
    expect(calendar).not.toContain('const compact')
    expect(calendar).not.toContain('!compact')
  })

  it('以北京时间今天为最晚可选边界：主日历展示完整月份，未来日灰显禁用，未来月、未来年不渲染', () => {
    expect(calendar).toContain('galleryCalendarDaysUntil,')
    // 主日历展示完整月份，未来日期保留为灰显禁用格，不再在月初留下大片空白。
    expect(calendar).toContain('const calendarPages = computed(() => {')
    expect(calendar).toContain('visibleCalendar: galleryCalendarDays(key).slice(0, weeks * 7)')
    expect(calendar).toContain("'is-future': day > today")
    expect(calendar).toContain(':disabled="day > today"')
    expect(calendar).toContain('.calendar-search-day.is-future { border-color: transparent; background: transparent; color: var(--muted); cursor: default; opacity: .58; }')
    // 可见徽标不加千分位，4 位数也可在窄格中与右侧数量并存；读屏标签仍保留完整本地化数字。
    expect(calendar).toContain("const badgeNumber = (value: number) => new Intl.NumberFormat(locale.value, { useGrouping: false }).format(value)")
    expect(calendar).toContain('const canNextMonth = computed(() => effectiveMonth.value < currentMonth.value)')
    // 下月箭头在当前月禁用；chooseMonth 本身再次拦截未来方向，避免键盘或迟到事件绕过。
    expect(calendar).toContain(':disabled="!canNextMonth"')
    expect(calendar).toContain('if (delta > 0 && !canNextMonth.value) return')
    expect(calendar).toContain('.calendar-search-nav:disabled { cursor: default; opacity: .35; }')
    // 主网格与跳转面板日期网格共用截止到今天的工具；未来月份不会渲染未来日期。
    expect(calendar).toContain('const jumpCalendar = computed(() => galleryCalendarDaysUntil(jumpMonthKey.value, today.value))')
    // 年月视图同样有未来上限：月份只到当前月、年份只到今年，年份翻页尾页对齐今年。
    expect(calendar).toContain('const jumpMonths = computed')
    expect(calendar).toContain('jumpYear.value < currentYear.value || month <= currentMonthNumber.value')
    expect(calendar).toContain('v-for="month in jumpMonths"')
    expect(calendar).toContain('galleryYearAllowed(year, today.value)')
    expect(calendar).toContain('const lastYearPage = computed(() => yearPageFor(currentYear.value))')
    expect(calendar).toContain('if (next < 1900 || next > lastYearPage.value) return')
    expect(calendar).not.toContain('LAST_YEAR_PAGE')
    // 日期选择入口也拒绝未来日/未来月，不能靠残留 DOM 或键盘事件绕过。
    expect(calendar).toContain('if (!galleryDayAllowed(day, today.value)) return')
    expect(calendar).toContain('if (!galleryMonthAllowed(day.slice(0, 7), today.value)) return')
    expect(calendar).toContain('if (jumpYear.value === currentYear.value && month > currentMonthNumber.value) return')
  })

  it('跳转面板日期格与主日历同款：左列日期/农历居中，右列图片数量并保持选中态与窄屏可读', () => {
    const jumpStyle = calendar.slice(calendar.indexOf('.calendar-jump-day-view'))
    const jumpDayRule = jumpStyle.slice(jumpStyle.indexOf('.calendar-jump-day {'), jumpStyle.indexOf('.calendar-jump-day:hover'))
    expect(jumpDayRule).toContain('display: grid;')
    expect(jumpDayRule).toContain('grid-template-columns: minmax(0, 1fr) auto;')
    expect(jumpDayRule).toContain('grid-template-rows: minmax(0, 1fr);')
    expect(jumpDayRule).toContain('column-gap: 2px;')
    expect(jumpDayRule).toContain('align-items: center;')
    expect(jumpDayRule).toContain('text-align: left;')
    const jumpContentRule = jumpStyle.slice(jumpStyle.indexOf('.calendar-jump-day-content {'), jumpStyle.indexOf('.calendar-jump-day strong'))
    expect(jumpContentRule).toContain('grid-column: 1;')
    expect(jumpContentRule).toContain('grid-row: 1;')
    expect(jumpContentRule).toContain('align-items: center;')
    const jumpCountRule = jumpStyle.slice(jumpStyle.indexOf('.calendar-jump-day-count {'), jumpStyle.indexOf('.calendar-jump-day.selected .calendar-jump-day-count'))
    expect(jumpCountRule).toContain('grid-column: 2;')
    expect(jumpCountRule).toContain('grid-row: 1;')
    expect(jumpCountRule).toContain('align-self: center;')
    expect(jumpCountRule).toContain('justify-self: end;')
    // 选中日的数量胶囊用反色半透明底，保持与日期/农历同一层级。
    expect(jumpStyle).toContain('.calendar-jump-day.selected .calendar-jump-day-count { background: color-mix(in srgb, var(--accent-ink) 22%, transparent); color: var(--accent-ink); }')
  })

  it('r73 窄屏：移动端卡片保留两侧留白、≤360 保留目标环与今天作用范围、320～380 收紧面板，今天带 aria-current', () => {
    const mobile = mediaBlock(calendar, 'max-width: 700px')
    expect(mobile).toContain('.calendar-search { width: calc(100% - 22px); margin: 0 11px 4px; }')
    // r73 删除旧的 361～420 与 ≤360 字号特例，直接沿用拍摄策划日历的紧凑字号。
    expect(calendar).not.toContain('@media (max-width: 420px)')
    const tiny = mediaBlock(calendar, 'max-width: 360px')
    expect(tiny).toContain('.calendar-goal-trigger { max-width: 72px; justify-content: center; padding: 0 5px 0 4px; }')
    expect(tiny).toContain('.calendar-goal-value { display: none; }')
    expect(tiny).not.toContain('.calendar-goal-caption { display: none; }')
    expect(tiny).not.toContain('.calendar-search { width:')
    // 千位以上徽标在 430 基准宽度也收紧，4 位数不挤掉农历。
    expect(calendar).toContain('.calendar-search-day-count.is-wide { padding: 0 1px; font-size: 6.5px; line-height: 1; }')
    expect(calendar).toContain('.calendar-jump-day-count.is-wide { padding: 0 1px; font-size: 8px; }')
    const jumpNarrow = mediaBlock(calendar, 'max-width: 380px')
    expect(jumpNarrow).toContain('.calendar-jump-panel { padding: 10px 8px; }')
    expect(jumpNarrow).toContain('.calendar-jump-day { column-gap: 1px; padding: 2px 1px; }')
    expect(jumpNarrow).toContain('.calendar-jump-day-count { padding: 0 1px; border-radius: 4px; font-size: 9px; line-height: 1.15; }')
    expect(jumpNarrow).toContain('.calendar-jump-day-count.is-wide { font-size: 6.5px; }')
    // 主日历与面板的今天都通过 aria-current="date" 表达，读屏不再只能依赖边框颜色。
    expect(calendar.match(/:aria-current="day === today \? 'date' : undefined"/g) ?? []).toHaveLength(2)
  })

  it('跳转面板农历字号放大到 9.5px（窄屏 8px）', () => {
    const jumpRule = calendar.slice(calendar.indexOf('.calendar-jump-lunar {'), calendar.indexOf('.calendar-jump-lunar.is-festival'))
    expect(jumpRule).toContain('font-size: 9.5px;')
    expect(jumpRule).not.toContain('font-size: 8px;')
  })
})

describe('r42 首页搜索工具栏', () => {
  it('GallerySearchPanel 新增 toolbar prop；首页传 toolbar，选择器仍只传 hide-search', () => {
    expect(panel).toContain('toolbar?: boolean')
    expect(panel).toContain('hideSearch?: boolean')
    // r43 起 :show-clear 表达式内含 `>`，旧 `[^>]*` 正则会被截断；改为提取完整开标签后校验 ref 与 toolbar。
    const homeTag = pageSearchPanelTag(page)
    expect(homeTag).not.toContain('searchPanelRef')
    expect(homeTag).toMatch(/\stoolbar\b/)
    expect(homeTag).toContain('@search-focus="handleSearchFocus"')
    expect(homeTag).toContain('@search-blur="handleSearchBlur"')
    expect(homeTag).not.toContain('hide-search')
    expect(page).not.toMatch(/<GallerySearchPanel[^>]*hide-search[^>]*\/>/)
    const pickerTag = picker.match(/<GallerySearchPanel[^>]*\/>/)?.[0] ?? ''
    expect(pickerTag).toContain('<GallerySearchPanel')
    expect(pickerTag).toContain('hide-search')
    expect(pickerTag).not.toMatch(/\btoolbar\b/)
  })

  it('首页默认只渲染加号旁的悬浮搜索图标，点击后展开输入框，输入框无 placeholder', () => {
    // 工具栏不再渲染放大镜展开按钮；搜索输入只由 hide-search 控制隐藏。
    expect(panel).not.toContain('class="gallery-search-toggle"')
    expect(panel).not.toContain('searchExpanded')
    expect(panel).not.toContain('toggleSearch')
    expect(panel).toContain('const searchOpen = ref(false)')
    expect(panel).toContain('<Teleport v-if="!hideSearch" to="body" :disabled="!toolbar">')
    expect(panel).toContain('v-if="toolbar && !searchOpen"')
    expect(panel).toContain('class="gallery-floating-search-trigger"')
    expect(panel).toContain('@click="openSearch"')
    expect(panel).toContain(':aria-expanded="searchOpen"')
    expect(panel).toContain('aria-controls="gallery-search-input"')
    expect(panel).toContain('<div v-if="!toolbar || searchOpen" class="gallery-condition-body text-condition" :class="{ \'gallery-floating-search\': toolbar }">')
    expect(panel).not.toContain('<template v-if="!hideSearch && searchExpanded">')
    const rowStart = panel.indexOf('class="gallery-search-row"')
    const searchStart = panel.indexOf('<Teleport v-if="!hideSearch"')
    const conditionStart = panel.indexOf('<div v-if="modelValue.kind === \'color\'"')
    expect(rowStart).toBeGreaterThan(-1)
    expect(searchStart).toBeGreaterThan(rowStart)
    expect(conditionStart).toBeGreaterThan(searchStart)

    const inputStart = panel.indexOf('<el-input', panel.indexOf('class="gallery-condition-body text-condition"'))
    expect(inputStart).toBeGreaterThan(-1)
    const inputTag = panel.slice(inputStart, panel.indexOf('>', inputStart) + 1)
    expect(inputTag).toContain('id="gallery-search-input"')
    expect(inputTag).toContain('ref="searchInput"')
    expect(inputTag).toContain(':aria-label="t(\'gallery.searchPlaceholder\')"')
    expect(inputTag).toContain('clearable')
    expect(inputTag).not.toContain('placeholder=')
    expect(inputTag).toContain('@focus="handleSearchFocus"')
    expect(inputTag).toContain('@blur="handleSearchBlur"')
    expect(panel).toContain('<template #prefix><el-icon aria-hidden="true"><Search /></el-icon></template>')
    expect(panel).not.toContain('searchDescriptionPlaceholder')
  })

  it('搜索框常驻后不再需要 collapseSearch，首页重置与认证重置只需恢复查询状态', () => {
    expect(panel).not.toContain('collapseSearch')
    expect(panel).not.toContain('defineExpose')
    expect(page).not.toContain('searchPanelRef')
    const resetBody = sliceBetween(page, 'function resetFilters()', '/** 将双指距离吸附')
    expect(resetBody).toContain('libraryFilters.value = {}')
    expect(resetBody).toContain('gallerySearch.value = createGallerySearchState()')
    expect(resetBody).toContain("sort.value = 'created_desc'")
    expect(resetBody).not.toContain('collapseSearch')
    // 账号/空间切换导致查询状态重置时不再需要收起搜索框。
    const authBody = sliceBetween(page, 'watch(() => [auth.orgid', '/** 只在当前页有未完成任务')
    expect(authBody).toContain('gallerySearch.value = createGallerySearchState()')
    expect(authBody).not.toContain('collapseSearch')
  })

  it('颜色/标签/人数按钮只显示图标，不再渲染文字标签，完整 aria-label/title 保留', () => {
    const tabsStart = panel.indexOf('class="gallery-condition-tabs"')
    expect(tabsStart).toBeGreaterThan(-1)
    const tabs = panel.slice(tabsStart, panel.indexOf('</nav>', tabsStart))
    expect(tabs).toContain(':aria-label="t(option.label)"')
    expect(tabs).toContain(':title="t(option.label)"')
    expect(tabs).toContain('class="condition-color-ring"')
    expect(tabs).toContain('<el-icon v-else aria-hidden="true"><component :is="option.icon" /></el-icon>')
    expect(tabs).not.toContain('condition-tab-label')
    expect(panel).not.toContain('condition-tab-label')
    expect(panel).not.toContain("t('gallery.conditionColorShort')")
    const ring = cssRule(panel, '.condition-color-ring')
    expect(ring).toContain('conic-gradient(')
    expect(ring).toContain('-webkit-mask:')
    expect(ring).toContain('mask: radial-gradient(')
    // 三个筛选入口仍指向原有 i18n 键，文字只保留在 aria-label/title 中。
    expect(panel).toContain("{ kind: 'color' as const, label: 'gallery.conditionColor' }")
    expect(panel).toContain("{ kind: 'tags' as const, icon: CollectionTag, label: 'gallery.conditionTags' }")
    expect(panel).toContain("{ kind: 'people' as const, icon: User, label: 'gallery.conditionPeople' }")
    // 非 toolbar 布局不渲染文字标签，保留原提示点逻辑。
    expect(panel).toContain('v-if="!toolbar && modelValue.kind === option.kind && conditionHasValue"')
  })

  it('.is-toolbar 样式：三列等宽筛选、40px 筛选按钮、加号旁悬浮搜索图标', () => {
    const panelRule = cssRule(refined, '.gallery-search-panel.is-toolbar')
    expect(panelRule).toContain('max-width: 480px;')
    expect(panelRule).toContain('margin-top: 2px;')
    expect(panelRule).toContain('gap: 6px;')
    const rowRule = cssRule(refined, '.gallery-search-row.is-toolbar')
    expect(rowRule).toContain('display: grid;')
    expect(rowRule).toContain('grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);')
    expect(rowRule).toContain('align-items: center;')
    expect(rowRule).toContain('gap: 6px;')
    // 搜索行本身是 flex 单行；旧布局的纵向大搜索框不再成立。
    expect(cssRule(panel, '.gallery-search-row')).toContain('display: flex;')
    expect(cssRule(panel, '.gallery-search-row')).toContain('align-items: center;')
    expect(refined).not.toContain('.gallery-search-toggle')
    const tabsRule = cssRule(refined, '.gallery-condition-tabs.is-toolbar')
    expect(tabsRule).toContain('display: grid;')
    expect(tabsRule).toContain('width: max-content;')
    expect(tabsRule).toContain('justify-self: center;')
    expect(tabsRule).toContain('grid-column: 2;')
    expect(tabsRule).toContain('grid-template-columns: repeat(3, 40px);')
    const clearRule = cssRule(refined, '.gallery-filter-clear')
    expect(clearRule).toContain('grid-column: 3;')
    expect(clearRule).toContain('justify-self: end;')
    const tabRule = cssRule(refined, '.gallery-condition-tabs.is-toolbar .gallery-condition-tab')
    expect(tabRule).toContain('display: grid;')
    expect(tabRule).toContain('width: 40px;')
    expect(tabRule).toContain('height: 40px;')
    expect(tabRule).toContain('place-items: center;')
    expect(tabRule).toContain('padding: 0;')
    expect(refined).not.toContain('condition-tab-label')
    // 搜索图标与展开输入框都 Teleport 到 body，固定在加号左侧与底部导航上方。
    const triggerRule = cssRule(refined, '.gallery-floating-search-trigger')
    expect(triggerRule).toContain('position: fixed;')
    expect(triggerRule).toContain('z-index: 46;')
    expect(triggerRule).toContain('right: 90px;')
    expect(triggerRule).toContain('bottom: calc(82px + env(safe-area-inset-bottom));')
    expect(triggerRule).toContain('width: 56px;')
    expect(triggerRule).toContain('height: 56px;')
    expect(triggerRule).toContain('border-radius: 18px;')
    expect(cssRule(refined, '.gallery-floating-search-trigger > .el-icon')).toContain('font-size: 22px;')
    const floatingRule = cssRule(refined, '.gallery-floating-search.gallery-condition-body')
    expect(floatingRule).toContain('position: fixed;')
    expect(floatingRule).toContain('z-index: 46;')
    expect(floatingRule).toContain('right: 90px;')
    expect(floatingRule).toContain('bottom: calc(92px + env(safe-area-inset-bottom));')
    expect(floatingRule).toContain('width: min(260px, calc(100vw - 86px));')
    expect(floatingRule).not.toContain('left: 50%;')
    expect(floatingRule).not.toContain('transform: translateX(-50%);')
    const mobileFloat = mediaBlock(refined, 'max-width: 768px')
    const mobileTrigger = cssRule(mobileFloat, '.gallery-floating-search-trigger')
    expect(mobileTrigger).toContain('right: 78px;')
    expect(mobileTrigger).toContain('width: 52px;')
    expect(mobileTrigger).toContain('height: 52px;')
    expect(mobileTrigger).toContain('border-radius: 16px;')
    expect(cssRule(mobileFloat, '.gallery-floating-search.gallery-condition-body')).toContain('bottom: calc(90px + env(safe-area-inset-bottom));')
    const wrapperRule = cssRule(refined, '.gallery-floating-search .gallery-text-search .el-input__wrapper')
    expect(wrapperRule).toContain('min-height: 36px;')
    expect(wrapperRule).toContain('padding-inline: 10px;')
    expect(wrapperRule).toContain('border-radius: 11px;')
    expect(wrapperRule).toContain('box-shadow: 0 10px 28px rgb(30 39 48 / 16%)')
    expect(wrapperRule).toContain('!important;')
    expect(wrapperRule).toContain('backdrop-filter: blur(18px) saturate(160%);')
    expect(cssRule(refined, '.gallery-floating-search .gallery-text-search .el-input__inner')).toContain('font-size: 12px;')
    const prefixRule = cssRule(refined, '.gallery-floating-search .gallery-text-search .el-input__prefix')
    expect(prefixRule).toContain('color: var(--muted);')
    expect(prefixRule).toContain('font-size: 14px;')
    expect(refined).toContain('body:has(.gallery-workspace .gallery-manage-bar) :is(.gallery-floating-search, .gallery-floating-search-trigger)')
  })
})

describe('悬浮搜索图标与键盘结果滚动', () => {
  it('默认只显示加号旁的搜索图标，点击后展开输入框并聚焦', () => {
    expect(panel).toContain('<Teleport v-if="!hideSearch" to="body" :disabled="!toolbar">')
    expect(panel).toContain('v-if="toolbar && !searchOpen"')
    expect(panel).toContain('class="gallery-floating-search-trigger"')
    expect(panel).toContain('@click="openSearch"')
    expect(panel).toContain(':aria-expanded="searchOpen"')
    expect(panel).toContain('aria-controls="gallery-search-input"')
    expect(panel).toContain('v-if="!toolbar || searchOpen"')
    expect(panel).toContain('@focus="handleSearchFocus"')
    expect(panel).toContain('@blur="handleSearchBlur"')
    expect(panel).toContain('const searchOpen = ref(false)')
    const openBody = sliceBetween(panel, 'function openSearch()', 'function handleSearchFocus()')
    expect(openBody).toContain('searchOpen.value = true')
    expect(openBody).toContain('void nextTick(() => searchInput.value?.focus())')
    const blurBody = sliceBetween(panel, 'function handleSearchBlur()', 'onBeforeUnmount')
    expect(blurBody).toContain('searchBlurTimer = window.setTimeout')
    expect(blurBody).toContain('if (!searchFocused.value) searchOpen.value = false')
    expect(blurBody).toContain('120')
    const trigger = cssRule(refined, '.gallery-floating-search-trigger')
    expect(trigger).toContain('position: fixed;')
    expect(trigger).toContain('z-index: 46;')
    expect(trigger).toContain('right: 90px;')
    expect(trigger).toContain('bottom: calc(82px + env(safe-area-inset-bottom));')
    const mobile = mediaBlock(refined, 'max-width: 768px')
    expect(cssRule(mobile, '.gallery-floating-search-trigger')).toContain('right: 78px;')
    expect(cssRule(refined, '.gallery-floating-search .gallery-text-search .el-input__wrapper')).toContain('min-height: 36px;')
    expect(cssRule(refined, '.gallery-floating-search .gallery-text-search .el-input__wrapper.is-focus')).toContain('inset 0 0 0 1px var(--accent)')
    expect(refined).toContain('body:has(.gallery-floating-search input:focus) .gallery-workspace .gallery-main')
  })

  it('搜索聚焦后把结果区滚到顶部，并在输入法改变视口后校正一次', () => {
    const tag = pageSearchPanelTag(page)
    expect(tag).toContain('@search-focus="handleSearchFocus"')
    expect(tag).toContain('@search-blur="handleSearchBlur"')
    expect(page).toContain('function handleSearchFocus(): void')
    expect(page).toContain('function handleSearchBlur(): void')
    expect(page).toContain('function handleSearchViewportResize(): void')
    expect(page).toContain('function scrollSearchResultsToTop(): void')
    const scrollBody = sliceBetween(page, 'function searchResultTarget()', 'function handleSearchFocus()')
    expect(scrollBody).toContain("querySelector<HTMLElement>('.inspiration-grid, .gallery-empty')")
    expect(scrollBody).toContain('const top = target.getBoundingClientRect().top + window.scrollY')
    expect(scrollBody).toContain('window.scrollTo({ top, behavior: \'smooth\' })')
    expect(page).toContain("window.visualViewport?.addEventListener('resize', handleSearchViewportResize)")
    expect(page).toContain("window.addEventListener('resize', handleSearchViewportResize)")
    const focusBody = sliceBetween(page, 'function handleSearchFocus()', 'function handleSearchBlur()')
    expect(focusBody).toContain('searchResultScrollUntil = performance.now() + 1200')
    expect(focusBody).toContain('scrollSearchResultsToTop()')
    expect(focusBody).toContain('320')
    expect(page).toContain("window.removeEventListener('resize', handleSearchViewportResize)")
    expect(page).toContain("window.visualViewport?.removeEventListener('resize', handleSearchViewportResize)")
  })
})

describe('图库即时展示与自动翻页', () => {
  it('首屏与后续翻页使用灰色骨架占位，不再显示加载等待或加载更多按钮', () => {
    expect(page).toContain('const loadingMore = ref(false)')
    expect(page).toContain('const loadMoreSentinel = ref<HTMLElement | null>(null)')
    const skeletonBody = sliceBetween(page, 'const skeletonCount = computed', 'const selectedImages = computed')
    expect(skeletonBody).toContain('if (!loading.value) return 0')
    expect(skeletonBody).toContain('if (!items.value.length) return Math.min(pageSize, total.value || pageSize)')
    expect(skeletonBody).toContain('if (!loadingMore.value) return 0')
    expect(page).toContain('ref="loadMoreSentinel"')
    expect(page).toContain('class="inspiration-grid gallery-skeleton-grid"')
    expect(page).toContain('class="gallery-skeleton-card"')
    expect(page).not.toContain('class="gallery-loading"')
    expect(page).not.toContain('class="load-more-wrap"')
    expect(page).not.toContain("t('gallery.loadMore')")
    const skeletonRule = cssRule(page, '.gallery-skeleton-card')
    expect(skeletonRule).toContain('aspect-ratio: 2 / 3;')
    expect(skeletonRule).toContain('background: var(--surface-muted);')
    expect(page).toContain('.gallery-skeleton-card::after')
    expect(page).toContain('@keyframes gallery-skeleton-shimmer')
    const thumbnail = source('./components/InspirationThumbnail.vue')
    expect(thumbnail).toContain('class="thumbnail-skeleton"')
    expect(thumbnail).not.toContain('v-else-if="loading && !previewUrl"')
    expect(cssRule(thumbnail, '.thumbnail-skeleton')).toContain('background: var(--surface-muted);')
    expect(thumbnail).toContain('@keyframes thumbnail-skeleton-shimmer')
  })

  it('缩略图灰块保持到预览图完成解码，不再一生成对象地址就撤下', () => {
    const thumbnail = source('./components/InspirationThumbnail.vue')
    expect(thumbnail).toContain('const previewReady = ref(false)')
    expect(thumbnail).toContain('function previewImageLoaded(event: Event): void')
    expect(thumbnail).toContain('previewReady.value = true')
    expect(thumbnail).toContain('@load="previewImageLoaded"')
    expect(thumbnail).toContain('v-if="!previewReady && !detailReady && !highResReady && !failed"')
    const resetBody = sliceBetween(thumbnail, 'function resetImages()', 'watch(() =>')
    expect(resetBody).toContain('previewReady.value = false')
  })

  it('接近已加载结果末尾时自动加载下一页，并在卸载时移除滚动监听', () => {
    expect(page).toContain('function maybeLoadMore(): void')
    const maybeBody = sliceBetween(page, 'function maybeLoadMore()', 'async function loadTags()')
    expect(maybeBody).toContain('if (galleryZoomTransitionPending || !active.value || restoring || loading.value || error.value || !hasMore.value) return')
    expect(maybeBody).toContain('sentinel.getBoundingClientRect().top <= window.innerHeight + 600')
    expect(maybeBody).toContain('void loadPage(page.value + 1)')
    expect(page).toContain('void nextTick(() => maybeLoadMore())')
    expect(page).toContain("window.addEventListener('scroll', maybeLoadMore, { passive: true })")
    expect(page).toContain("window.removeEventListener('scroll', maybeLoadMore)")
  })
})

describe('r42 排序：自绘浮层替代 ElDropdown', () => {
  it('移除 el-dropdown 与 @command，排序浮层直接锚定按钮下方并覆盖图片网格', () => {
    expect(page).not.toContain('<el-dropdown')
    expect(page).not.toContain('el-dropdown__popper')
    expect(page).not.toContain('@command')
    expect(cssRule(page, '.gallery-sort')).toContain('position: relative;')
    const backdrop = cssRule(page, '.gallery-sort-backdrop')
    expect(backdrop).toContain('position: fixed;')
    expect(backdrop).toContain('z-index: 55;')
    expect(backdrop).toContain('inset: 0;')
    expect(backdrop).toContain('background: transparent;')
    const menu = cssRule(page, '.gallery-sort-menu')
    expect(menu).toContain('position: absolute;')
    expect(menu).toContain('z-index: 60;')
    expect(menu).toContain('top: calc(100% + 2px);')
    expect(menu).toContain('right: 0;')
    expect(menu).toContain('min-width: 148px;')
    // 菜单层级高于遮罩，确保覆盖在图片网格之上。
    expect(Number(menu.match(/z-index: (\d+);/)?.[1])).toBeGreaterThan(Number(backdrop.match(/z-index: (\d+);/)?.[1]))
    const option = cssRule(page, '.gallery-sort-option')
    expect(option).toContain('display: flex;')
    expect(option).toContain('min-height: 40px;')
  })

  it('菜单与按钮具备 ARIA 语义，遮罩阻断触摸/滚轮并支持点击、Esc 关闭', () => {
    const sortStart = page.indexOf('class="gallery-sort"')
    expect(sortStart).toBeGreaterThan(-1)
    const sortTemplate = page.slice(sortStart, page.indexOf('<div v-if="error"', sortStart))
    // 排序按钮：菜单语义、展开状态、关联菜单 id，键盘上下键直接打开。
    expect(sortTemplate).toContain('ref="sortButtonRef"')
    expect(sortTemplate).toContain(':aria-label="t(\'gallery.sort\')"')
    expect(sortTemplate).toContain('aria-haspopup="menu"')
    expect(sortTemplate).toContain(':aria-expanded="sortMenuOpen"')
    expect(sortTemplate).toContain('aria-controls="gallery-sort-menu"')
    expect(sortTemplate).toContain('@click="toggleSortMenu"')
    expect(sortTemplate).toContain('@keydown.down.prevent="openSortMenu"')
    expect(sortTemplate).toContain('@keydown.up.prevent="openSortMenu"')
    // 菜单自身：role=menu、id 与按钮关联，支持 ↑↓/Home/End。
    expect(sortTemplate).toContain('id="gallery-sort-menu"')
    expect(sortTemplate).toContain('ref="sortMenuRef"')
    expect(sortTemplate).toContain('role="menu"')
    expect(sortTemplate).toContain('@keydown.down.prevent="focusSortOption(1)"')
    expect(sortTemplate).toContain('@keydown.up.prevent="focusSortOption(-1)"')
    expect(sortTemplate).toContain('@keydown.home.prevent="focusSortOption(0, \'first\')"')
    expect(sortTemplate).toContain('@keydown.end.prevent="focusSortOption(0, \'last\')"')
    // 选项：menuitemradio + aria-checked + 当前项 Check 图标；色系搜索时禁用。
    expect(sortTemplate).toContain('v-for="option in sortOptions"')
    expect(sortTemplate).toContain('role="menuitemradio"')
    expect(sortTemplate).toContain(':aria-checked="sort === option.value"')
    expect(sortTemplate).toContain(':disabled="colorSearchActive"')
    expect(sortTemplate).toContain('@click="chooseSort(option.value)"')
    expect(sortTemplate).toContain('<el-icon v-if="sort === option.value" aria-hidden="true"><Check /></el-icon>')
    // Esc 在排序容器上关闭并还焦点；透明遮罩点击关闭，触摸/滚轮不穿透。
    expect(sortTemplate).toContain('@keydown.esc.stop.prevent="closeSortMenu(true)"')
    expect(sortTemplate).toContain('v-if="sortMenuOpen" class="gallery-sort-backdrop" aria-hidden="true" @click="closeSortMenu(true)" @touchmove.prevent @wheel.prevent')
    // 菜单直接渲染在容器内，不经过 Teleport/Popper。
    expect(sortTemplate).toContain('<div v-if="sortMenuOpen"')
    expect(sortTemplate).not.toContain('Teleport')
  })

  it('选项仍为收藏时间倒序/正序与最近编辑；色系检索固定 color_match，文本/标签/日期条件保持 AND', () => {
    const optionsStart = page.indexOf('const sortOptions = [')
    expect(optionsStart).toBeGreaterThan(-1)
    const options = page.slice(optionsStart, page.indexOf(']', optionsStart))
    expect(options).toContain("{ value: 'created_desc' as const, label: 'gallery.sortNewest' }")
    expect(options).toContain("{ value: 'created_asc' as const, label: 'gallery.sortOldest' }")
    expect(options).toContain("{ value: 'updated_desc' as const, label: 'gallery.sortEdited' }")
    expect(page).toContain("? t('gallery.sortColorMatch')")
    expect(page).toContain("const colorSearchActive = computed(() => gallerySearch.value.kind === 'color' && /^#[0-9a-f]{6}$/i.test(gallerySearch.value.color))")
    // 行为层：色系检索始终 color_match；文本、标签、项目与日期以 AND 方式同时提交。
    const color = { ...createGallerySearchState('color'), color: '#3a7bd5', query: '海边' }
    expect(inspirationRequestOptions(color, 'created_desc')).toMatchObject({ sort: 'color_match', color: '#3a7bd5', q: '海边' })
    const tags = { ...createGallerySearchState('tags'), query: '  日落  ', tagIds: ['tag-a', 'tag-b'], tagMatch: 'all' as const, tagSource: 'ai' as const }
    expect(inspirationRequestOptions(tags, 'updated_desc', { project: 'unassigned', date_from: '2026-12-20', date_to: '2026-12-20' })).toMatchObject({
      q: '日落',
      tagIds: ['tag-a', 'tag-b'],
      tagMatch: 'all',
      tag_source: 'ai',
      project: 'unassigned',
      date_from: '2026-12-20',
      date_to: '2026-12-20',
      sort: 'updated_desc',
    })
  })

  it('键盘/选择/关闭函数：方向键循环、Home/End 定位、选择后关闭并还焦点，setSort 仅接受三种值', () => {
    const optionButtons = sliceBetween(page, 'function sortOptionButtons()', '/** 排序菜单直接锚定')
    expect(optionButtons).toContain("sortMenuRef.value?.querySelectorAll<HTMLElement>('button:not(:disabled)')")
    const focusOption = sliceBetween(page, 'function focusSortOption', 'function openSortMenu')
    expect(focusOption).toContain('if (edge)')
    expect(focusOption).toContain("buttons[edge === 'first' ? 0 : buttons.length - 1]?.focus({ preventScroll: true })")
    expect(focusOption).toContain('const current = buttons.indexOf(document.activeElement as HTMLElement)')
    expect(focusOption).toContain('(current + delta + buttons.length) % buttons.length')
    expect(focusOption).toContain('buttons[next]?.focus({ preventScroll: true })')
    const openMenu = sliceBetween(page, 'function openSortMenu', 'function closeSortMenu')
    expect(openMenu).toContain('if (colorSearchActive.value) return')
    expect(openMenu).toContain('sortMenuOpen.value = true')
    expect(openMenu).toContain("button.getAttribute('aria-checked') === 'true'")
    expect(openMenu).toContain('?? buttons[0]')
    expect(openMenu).toContain('active?.focus({ preventScroll: true })')
    const closeMenu = sliceBetween(page, 'function closeSortMenu', 'function toggleSortMenu')
    expect(closeMenu).toContain('if (!sortMenuOpen.value) return')
    expect(closeMenu).toContain('sortMenuOpen.value = false')
    expect(closeMenu).toContain('if (restoreFocus) void nextTick(() => sortButtonRef.value?.focus({ preventScroll: true }))')
    const toggle = sliceBetween(page, 'function toggleSortMenu', 'function chooseSort')
    expect(toggle).toContain('if (sortMenuOpen.value) closeSortMenu()')
    expect(toggle).toContain('else openSortMenu()')
    const choose = sliceBetween(page, 'function chooseSort', '/** 重试只提交')
    expect(choose).toContain('sortMenuOpen.value = false')
    expect(choose).toContain('setSort(value)')
    expect(choose).toContain('void nextTick(() => sortButtonRef.value?.focus({ preventScroll: true }))')
    const setSortBody = sliceBetween(page, 'function setSort', 'function sortOptionButtons')
    expect(setSortBody).toContain("value === 'created_desc' || value === 'created_asc' || value === 'updated_desc'")
    // 旧实现通过 @command 派发排序；新实现统一走 chooseSort -> setSort。
    expect(page).not.toContain('@command="setSort"')
  })

  it('色系搜索激活、列表清空或页面失活时关闭排序菜单', () => {
    expect(page).toContain('watch(colorSearchActive, active => { if (active) sortMenuOpen.value = false })')
    expect(page).toContain('watch(() => items.value.length, length => { if (!length) sortMenuOpen.value = false })')
    expect(page).toMatch(/onDeactivated\(\(\) => \{[^}]*sortMenuOpen\.value = false/)
  })
})

describe('r42 中英文文案', () => {
  const zhKeys = leafKeys(zh)
  const enKeys = leafKeys(en)

  it('中英文键集合一致；allDates 与 searchDescriptionPlaceholder 已移除；conditionColorShort 存在且中英值正确', () => {
    expect(enKeys.sort()).toEqual(zhKeys.sort())
    for (const keys of [zhKeys, enKeys]) {
      expect(keys).not.toContain('library.allDates')
      expect(keys).not.toContain('searchDescriptionPlaceholder')
      expect(keys).toContain('conditionColorShort')
    }
    expect(zh.conditionColorShort).toBe('颜色')
    expect(en.conditionColorShort).toBe('Color')
    expect((zh.library as Record<string, unknown>).allDates).toBeUndefined()
    expect((en.library as Record<string, unknown>).allDates).toBeUndefined()
    expect(zh.searchDescriptionPlaceholder).toBeUndefined()
    expect(en.searchDescriptionPlaceholder).toBeUndefined()
  })

  it('r42 用到的搜索/筛选/排序文案键在中英文中都存在', () => {
    for (const key of ['searchPlaceholder', 'searchConditions', 'conditionColor', 'conditionColorShort', 'conditionTags', 'conditionPeople', 'sort', 'sortNewest', 'sortOldest', 'sortEdited', 'sortColorMatch', 'clearFilters', 'clearFiltersShort']) {
      expect(zhKeys, `zh ${key}`).toContain(key)
      expect(enKeys, `en ${key}`).toContain(key)
    }
  })
})

describe('r43 日历跳转面板：年/月标题按钮增加下拉箭头', () => {
  const arrow = '<el-icon aria-hidden="true"><ArrowDown /></el-icon>'
  const heading = sliceBetween(calendar, 'class="calendar-jump-heading"', '<button type="button" class="calendar-jump-close"')
  const dayView = sliceBetween(heading, "<template v-if=\"jumpMode === 'day'\">", "<template v-else-if=\"jumpMode === 'month'\">")
  const monthView = sliceBetween(heading, "<template v-else-if=\"jumpMode === 'month'\">", '<template v-else>')
  const yearView = sliceBetween(heading, '<template v-else>', '</template>')

  it('日期视图：年、月按钮文字仍在 span 中，箭头图标位于文字之后且仅作视觉提示', () => {
    const buttons = jumpTitleButtons(dayView)
    expect(buttons).toHaveLength(2)
    const [yearButton = '', monthButton = ''] = buttons
    expect(yearButton).toContain('@click="showYearMode"')
    expect(yearButton).toContain("<span>{{ t('gallery.library.yearButton', { year: jumpYear }) }}</span>")
    expect(yearButton).toContain(arrow)
    expect(yearButton.indexOf('<span>')).toBeLessThan(yearButton.indexOf(arrow))
    expect(monthButton).toContain('@click="showMonthMode"')
    expect(monthButton).toContain("<span>{{ galleryMonthName(jumpMonth, locale, 'long') }}</span>")
    expect(monthButton).toContain(arrow)
    expect(monthButton.indexOf('<span>')).toBeLessThan(monthButton.indexOf(arrow))
    // aria-hidden 让图标不进入按钮的可访问名称，文字仍由 span 提供。
    expect(yearButton).toContain('<el-icon aria-hidden="true">')
    expect(monthButton).toContain('<el-icon aria-hidden="true">')
    expect(dayView).not.toContain('calendar-jump-caption')
  })

  it('月份视图：年按钮同样带箭头，月份说明保留；年份视图无年月标题按钮，只保留翻页箭头与年份范围', () => {
    const monthButtons = jumpTitleButtons(monthView)
    expect(monthButtons).toHaveLength(1)
    const monthYearButton = monthButtons[0] ?? ''
    expect(monthYearButton).toContain('@click="showYearMode"')
    expect(monthYearButton).toContain("<span>{{ t('gallery.library.yearButton', { year: jumpYear }) }}</span>")
    expect(monthYearButton).toContain(arrow)
    expect(monthYearButton.indexOf('<span>')).toBeLessThan(monthYearButton.indexOf(arrow))
    expect(monthView).toContain("<span class=\"calendar-jump-caption\">{{ t('gallery.library.chooseMonth') }}</span>")
    expect(monthView).not.toContain('showMonthMode')
    // 年份视图没有年月标题按钮，也没有下拉箭头。
    expect(jumpTitleButtons(yearView)).toHaveLength(0)
    expect(yearView).not.toContain('calendar-jump-title-button')
    expect(yearView).not.toContain(arrow)
    expect(yearView).not.toContain('showYearMode')
    expect(yearView).not.toContain('showMonthMode')
    expect(yearView).toContain('<el-icon aria-hidden="true"><ArrowLeft /></el-icon>')
    expect(yearView).toContain('<el-icon aria-hidden="true"><ArrowRight /></el-icon>')
    expect(yearView).toContain("t('gallery.library.yearRange', { from: jumpYearRange.from, to: jumpYearRange.to })")
    expect(yearView).toContain('@click="shiftYearPage(-12)"')
    expect(yearView).toContain('@click="shiftYearPage(12)"')
    // 整个标题区恰有 3 个下拉箭头（日视图年/月 + 月份视图年），不会误加到年份视图或主日历标题。
    expect(heading.split(arrow)).toHaveLength(4)
  })

  it('带箭头的年/月按钮仍绑定原处理函数，年→月→日跳转与关闭还焦点行为不变', () => {
    const showYear = sliceBetween(calendar, 'function showYearMode(): void {', 'function showMonthMode')
    expect(showYear).toContain('yearPage.value = yearPageFor(jumpYear.value)')
    expect(showYear).toContain("jumpMode.value = 'year'")
    const showMonth = sliceBetween(calendar, 'function showMonthMode(): void {', 'function shiftYearPage')
    expect(showMonth).toContain("jumpMode.value = 'month'")
    expect(calendar).toContain('@click="chooseJumpYear(year)"')
    const chooseYear = sliceBetween(calendar, 'function chooseJumpYear(year: number): void {', '/** 选中月份')
    expect(chooseYear).toContain("jumpMode.value = 'month'")
    expect(chooseYear).toContain("emit('update:month', targetMonth)")
    const chooseMonth = sliceBetween(calendar, 'function chooseJumpMonth(month: number): void {', '/** 选中某天')
    expect(chooseMonth).toContain("jumpMode.value = 'day'")
    expect(chooseMonth).toContain("emit('update:month', jumpMonthKey.value)")
    const selectDay = sliceBetween(calendar, 'function selectJumpDay(day: string): void {', 'function jumpToday')
    expect(selectDay).toContain("emit('update:filters', { ...props.filters, date_from: day, date_to: day })")
    expect(selectDay).toContain('closeJump()')
    // 关闭（关闭按钮/遮罩/Esc 都走 closeJump）后焦点回到月份触发按钮。
    expect(calendar).toContain('if (restoreFocus) void nextTick(() => monthTrigger.value?.focus())')
    expect(calendar).toContain("if (event.key === 'Escape')")
  })

  it('标题按钮改为 inline-flex 居中并用 gap 排布，箭头图标 12px/0.78 不参与伸缩', () => {
    const buttonRule = cssRule(calendar, '.calendar-jump-title-button')
    expect(buttonRule).toContain('display: inline-flex;')
    expect(buttonRule).toContain('min-height: 32px;')
    expect(buttonRule).toContain('align-items: center;')
    expect(buttonRule).toContain('gap: 2px;')
    expect(buttonRule).toContain('white-space: nowrap;')
    expect(buttonRule).not.toContain('display: block;')
    const iconRule = cssRule(calendar, '.calendar-jump-title-button > .el-icon')
    expect(iconRule).toContain('flex: 0 0 auto;')
    expect(iconRule).toContain('font-size: 12px;')
    expect(iconRule).toContain('opacity: .78;')
  })
})

describe('r43 清除筛选：从结果行移入首页工具栏', () => {
  it('r60 清除按钮固定在筛选组之后、人数右侧，只显示重置图标，筛选生效即显示', () => {
    expect(panel).toContain('showClear?: boolean')
    expect(panel).toContain("const emit = defineEmits<{ 'update:modelValue': [value: GallerySearchState]; clear: []; 'search-focus': []; 'search-blur': [] }>()")
    // 行 class 不再依赖 has-clear，避免清除按钮在筛选组内被重排。
    expect(panel).toContain(":class=\"{ 'is-toolbar': toolbar }\"")
    expect(panel).not.toContain("'has-clear'")
    const rowStart = panel.indexOf('class="gallery-search-row"')
    expect(rowStart).toBeGreaterThan(-1)
    const row = panel.slice(rowStart, panel.indexOf('<Teleport v-if="!hideSearch"', rowStart))
    const navStart = row.indexOf('class="gallery-condition-tabs"')
    const navEnd = row.indexOf('</nav>')
    expect(navStart).toBeGreaterThan(-1)
    expect(navEnd).toBeGreaterThan(-1)
    const clearStart = row.indexOf('class="gallery-filter-clear"')
    // 清除按钮在 nav 结束之后渲染，因此 DOM 与视觉顺序都固定在人数右侧。
    expect(clearStart).toBeGreaterThan(navEnd)
    expect(row.slice(navEnd, row.indexOf('</div>', navEnd))).toContain('class="gallery-filter-clear"')
    const clearButton = row.slice(row.lastIndexOf('<button', clearStart), row.indexOf('</button>', clearStart) + '</button>'.length)
    expect(clearButton).toContain('v-if="toolbar && showClear"')
    expect(clearButton).not.toContain('option.kind')
    expect(clearButton).toContain('type="button"')
    expect(clearButton).toContain('class="gallery-filter-clear"')
    expect(clearButton).toContain(':aria-label="t(\'gallery.clearFilters\')"')
    expect(clearButton).toContain(':title="t(\'gallery.clearFilters\')"')
    expect(clearButton).toContain('@click="clearFilters"')
    expect(clearButton).toContain('<el-icon aria-hidden="true"><RefreshLeft /></el-icon>')
    // 图标按钮不渲染短文字；完整文案留给 aria-label/title 和空态按钮。
    expect(clearButton).not.toContain('{{')
    expect(clearButton).not.toContain('clearFiltersShort')
    expect(panel).toContain("import { CollectionTag, Operation, RefreshLeft, Search, User } from '@element-plus/icons-vue'")
    expect(page).toContain("t('gallery.clearFilters')")
    // 筛选组内保持颜色→标签→人数，清除位于整个筛选组之后。
    const options = sliceBetween(panel, 'const conditionOptions = [', ']')
    expect(options).toContain("{ kind: 'color' as const, label: 'gallery.conditionColor' }")
    expect(options.indexOf("kind: 'color'")).toBeLessThan(options.indexOf("kind: 'tags'"))
    expect(options.indexOf("kind: 'tags'")).toBeLessThan(options.indexOf("kind: 'people'"))
    // 条件入口是可再次按下取消的筛选按钮，不是没有对应 tabpanel 的页签。
    expect(row).toContain('role="group"')
    expect(row).not.toContain('role="tab"')
    expect(row).toContain(':aria-pressed="modelValue.kind === option.kind"')
    expect(row).not.toContain(':aria-selected=')
    expect(row).not.toContain('gallery-search-toggle')
  })

  it('clearFilters 发出 clear 后按搜索展开状态还原焦点到输入框或搜索图标', () => {
    expect(panel).toContain('const searchInput = ref<{ focus: () => void } | null>(null)')
    expect(panel).toContain('const searchTrigger = ref<HTMLButtonElement | null>(null)')
    expect(panel).not.toContain('searchToggle')
    const clearBody = sliceBetween(panel, 'function clearFilters()', 'function setPeopleMin')
    expect(clearBody.indexOf("emit('clear')")).toBeGreaterThan(-1)
    expect(clearBody).toContain('if (searchOpen.value) searchInput.value?.focus()')
    expect(clearBody).toContain('else searchTrigger.value?.focus()')
    // 先通知首页重置，再在清除按钮随条件隐藏后的下一帧还焦点，避免焦点丢失。
    expect(clearBody.indexOf("emit('clear')")).toBeLessThan(clearBody.indexOf('nextTick'))
  })

  it('首页以 resetAvailable 控制清除入口（筛选生效或缩放离开五列），并通过 @clear="resetFilters" 接入完整重置', () => {
    const pageTag = pageSearchPanelTag(page)
    expect(pageTag).not.toContain('searchPanelRef')
    expect(pageTag).toContain('v-model="gallerySearch"')
    expect(pageTag).toContain(':tags="tags"')
    expect(pageTag).toContain(':tags-loading="tagsLoading"')
    expect(pageTag).toContain(':show-clear="resetAvailable"')
    expect(pageTag).toContain('@clear="resetFilters"')
    // 属性顺序：v-model → tags → tags-loading → show-clear → toolbar → clear。
    let cursor = 0
    for (const attribute of [
      'v-model="gallerySearch"',
      ':tags="tags"',
      ':tags-loading="tagsLoading"',
      ':show-clear="resetAvailable"',
      ' toolbar ',
      '@clear="resetFilters"',
    ]) {
      const index = pageTag.indexOf(attribute, cursor)
      expect(index, `属性顺序 ${attribute}`).toBeGreaterThanOrEqual(cursor)
      cursor = index + attribute.length
    }
    // 筛选生效或缩放离开五列就显示，空结果时仍可从工具栏直接清除；不再额外保留同义的 hasAnyFilters 别名。
    expect(page).toContain(':show-clear="resetAvailable"')
    const summary = sliceBetween(page, 'const activeFilterSummary = computed(', 'const filtersActive')
    expect(summary).toContain('galleryFilterSummary(gallerySearch.value, libraryFilters.value)')
    expect(page).toContain('const filtersActive = computed(() => activeFilterSummary.value.active)')
    expect(page).toContain("const resetAvailable = computed(() => filtersActive.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS || focusedImageID.value !== '')")
    expect(page).not.toContain('const hasAnyFilters')
    // 清除筛选复用首页完整重置：清空日期/搜索条件、恢复默认排序；搜索框保持常驻。
    const resetBody = sliceBetween(page, 'function resetFilters()', '/** 将双指距离吸附')
    expect(resetBody).toContain('libraryFilters.value = {}')
    expect(resetBody).toContain('gallerySearch.value = createGallerySearchState()')
    expect(resetBody).toContain("sort.value = 'created_desc'")
    expect(resetBody).toContain('gridColumns.value = DEFAULT_GALLERY_COLUMNS')
    expect(resetBody).toContain('gridZoom.value = 1')
    expect(resetBody).not.toContain('collapseSearch')
  })

  it('结果行不再有清除按钮与旧样式；空态 el-button 清除筛选仍保留', () => {
    // 旧的结果行清除按钮与样式已移除。
    expect(page).not.toContain('<button v-if="hasAnyFilters"')
    expect(page).not.toContain('.gallery-result-summary button')
    expect(page).not.toContain('gallery-filter-clear')
    const resultSummary = sliceBetween(page, '<div class="gallery-result-summary">', '</div>')
    expect(resultSummary).toContain("{{ filtersActive ? t('gallery.foundCount', { count: total }) : t('gallery.count', { count: total }) }}")
    expect(resultSummary).not.toContain('<button')
    // 空态继续使用完整文案“清除筛选”，工具栏则只保留图标和 aria/title。
    expect(page).toMatch(/<section v-else-if="!loading && !error && filtersActive" class="gallery-empty gallery-filter-empty">/)
    expect(page).toContain('<h2>{{ galleryFilteredEmptyTitle }}</h2>')
    const emptyState = sliceBetween(page, 'class="gallery-empty gallery-filter-empty"', '</section>')
    expect(emptyState).toContain("<el-button @click=\"resetFilters\">{{ t('gallery.clearFilters') }}</el-button>")
    expect(emptyState).not.toContain('gallery-filter-clear')
  })
})

describe('r43 清除筛选样式：图标按钮与 320px 窄屏间距', () => {
  it('r60 .gallery-filter-clear 为 40px 强调色图标按钮，与筛选入口同高同圆角', () => {
    const rule = cssRule(refined, '.gallery-filter-clear')
    for (const declaration of [
      'display: grid;',
      'width: 40px;',
      'height: 40px;',
      'place-items: center;',
      'padding: 0;',
      'border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--line));',
      'border-radius: 12px;',
      'background: color-mix(in srgb, var(--surface-overlay) 72%, transparent);',
      'color: var(--accent);',
    ]) expect(rule, declaration).toContain(declaration)
    expect(refined).toContain('body .gallery-workspace .gallery-filter-clear {')
    expect(refined).toContain('body .gallery-workspace .gallery-filter-clear > .el-icon {')
    expect(refined).toContain('body .gallery-workspace .gallery-filter-clear:hover {')
    expect(refined).toContain('body .gallery-workspace .gallery-filter-clear:focus-visible {')
    expect(cssRule(refined, '.gallery-filter-clear > .el-icon')).toContain('font-size: 18px;')
    const hover = cssRule(refined, '.gallery-filter-clear:hover')
    expect(hover).toContain('border-color: color-mix(in srgb, var(--accent) 42%, var(--line));')
    expect(hover).toContain('background: var(--accent-soft);')
    expect(hover).toContain('color: var(--accent);')
    const focus = cssRule(refined, '.gallery-filter-clear:focus-visible')
    expect(focus).toContain('outline: 2px solid var(--focus);')
    expect(focus).toContain('outline-offset: 2px;')
  })

  it('r60 320px 窄屏只收紧图标间距，不隐藏筛选或清除图标', () => {
    expect(cssRule(refined, '.gallery-search-row.is-toolbar')).toContain('gap: 6px;')
    const media = mediaBlock(refined, 'max-width: 340px')
    expect(cssRule(media, '.gallery-search-row.is-toolbar')).toContain('gap: 4px;')
    expect(cssRule(media, '.gallery-condition-tabs.is-toolbar')).toContain('gap: 4px;')
    expect(media).not.toContain('display: none')
    expect(media).not.toContain('condition-color-ring')
    expect(media).not.toContain('.gallery-filter-clear')
    // 窄屏不隐藏任何入口，四个操作按钮继续保持 40px 高度和宽度。
    expect(cssRule(refined, '.gallery-filter-clear')).toContain('width: 40px;')
    expect(cssRule(refined, '.gallery-condition-tabs.is-toolbar .gallery-condition-tab')).toContain('width: 40px;')
    expect(refined).toContain('@media (max-width: 340px) {')
  })

  it('条件行固定为左侧留白、筛选组居中、清除居右；搜索框在行下方常驻', () => {
    const row = cssRule(refined, '.gallery-search-row.is-toolbar')
    expect(row).toContain('grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);')
    const tabs = cssRule(refined, '.gallery-condition-tabs.is-toolbar')
    expect(tabs).toContain('grid-template-columns: repeat(3, 40px);')
    expect(tabs).toContain('justify-self: center;')
    expect(tabs).toContain('grid-column: 2;')
    const clear = cssRule(refined, '.gallery-filter-clear')
    expect(clear).toContain('grid-column: 3;')
    expect(clear).toContain('justify-self: end;')
    expect(panel).toContain('<Teleport v-if="!hideSearch" to="body" :disabled="!toolbar">')
    expect(refined).not.toContain('.gallery-search-row.is-toolbar.has-clear')
    expect(panel).toContain('v-if="toolbar && showClear"')
    expect(panel).not.toContain("'has-clear'")
    expect(page).toContain(':show-clear="resetAvailable"')
  })
})

describe('r63 条件面板不重复渲染清除入口', () => {
  it('首页工具栏已有全局重置时，颜色行、颜色展开面板和标签行都不再显示“清除条件”', () => {
    // 颜色行与标签行仅在无工具栏布局保留局部清除；首页由固定重置图标统一负责。
    expect(panel).toContain('<button v-if="!toolbar && modelValue.color" type="button" class="color-filter-clear" @click="chooseColor(\'\')">{{ t(\'gallery.clearCondition\') }}</button>')
    expect(panel).toContain('<button v-if="!toolbar && modelValue.tagIds.length" type="button" class="condition-clear" @click="patch({ tagIds: [] })">{{ t(\'gallery.clearCondition\') }}</button>')
    // 颜色展开面板内原本还有一个同义按钮，必须彻底移除，避免选择器场景同时出现两个颜色清除入口。
    const colorCopy = sliceBetween(panel, 'class="color-condition-copy"', "modelValue.kind === 'tags'")
    expect(colorCopy).not.toContain("t('gallery.clearCondition')")
    // 条件内部只保留颜色行与标签行两个局部入口，且都带 !toolbar 条件。
    expect(panel.match(/t\('gallery\.clearCondition'\)/g)).toHaveLength(2)
    const row = sliceBetween(panel, 'class="gallery-search-row"', '<Teleport v-if="!hideSearch"')
    expect(row.match(/class="gallery-filter-clear"/g)).toHaveLength(1)
  })

  it('无工具栏的选择器仍保留颜色与标签各一个局部清除入口，避免失去清除能力', () => {
    const pickerTag = picker.match(/<GallerySearchPanel[^>]*\/>/)?.[0] ?? ''
    expect(pickerTag).not.toMatch(/\btoolbar\b/)
    expect(panel).toContain('!toolbar && modelValue.color')
    expect(panel).toContain('!toolbar && modelValue.tagIds.length')
  })
})

describe('r43 中英文文案：新增 clearFiltersShort', () => {
  const zhKeys = leafKeys(zh)
  const enKeys = leafKeys(en)

  it('clearFiltersShort 与 clearFilters 中英均存在且值正确；clearFilters 前缀键集合一致', () => {
    expect(enKeys.sort()).toEqual(zhKeys.sort())
    expect(zhKeys.filter(key => key.startsWith('clearFilters')).sort()).toEqual(['clearFilters', 'clearFiltersShort'])
    expect(enKeys.filter(key => key.startsWith('clearFilters')).sort()).toEqual(['clearFilters', 'clearFiltersShort'])
    // 历史短文案键保留兼容；当前工具栏已改为纯图标，空态与无障碍标签仍用完整 Clear filters。
    expect(zh.clearFiltersShort).toBe('清除筛选')
    expect(en.clearFiltersShort).toBe('Clear')
    expect(zh.clearFilters).toBe('清除筛选')
    expect(en.clearFilters).toBe('Clear filters')
  })

  it('r42 的搜索/筛选/排序文案键在 r43 后仍全部保留', () => {
    for (const key of ['searchPlaceholder', 'searchConditions', 'conditionColor', 'conditionColorShort', 'conditionTags', 'conditionPeople', 'sort', 'sortNewest', 'sortOldest', 'sortEdited', 'sortColorMatch', 'clearFilters']) {
      expect(zhKeys, `zh ${key}`).toContain(key)
      expect(enKeys, `en ${key}`).toContain(key)
    }
  })
})

describe('r56 空结果文案：日期单独为空与日期内无匹配结果分开', () => {
  const keys = [
    'emptyDateTitle', 'emptyDateRangeTitle', 'emptyDateFilteredTitle', 'emptyQueryTitle',
    'emptyColorTitle', 'emptyTagsTitle', 'emptyPeopleTitle', 'emptyProjectTitle', 'emptyFilteredTitle',
  ]

  it('日期空态、范围空态与组合筛选空态使用不同且准确的中英文案', () => {
    for (const key of keys) {
      expect(leafKeys(zh), `zh ${key}`).toContain(key)
      expect(leafKeys(en), `en ${key}`).toContain(key)
    }
    expect(zh.emptyDateTitle).toBe('当前日期无存图')
    expect(zh.emptyDateRangeTitle).toBe('所选日期范围内无存图')
    expect(zh.emptyDateFilteredTitle).toBe('所选日期内没有符合条件的图片')
    expect(zh.emptyDateFilteredTitle).not.toBe(zh.emptyDateTitle)
    expect(en.emptyDateTitle).toBe('No images saved on this date')
    expect(en.emptyDateFilteredTitle).toBe('No images match the filters within this date')
    expect(zh.noMatches).toBeUndefined()
    expect(en.noMatches).toBeUndefined()
  })
})
