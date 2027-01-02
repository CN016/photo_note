import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(source(path)) as Record<string, unknown>

/** 按花括号配对取出顶层函数体，便于断言“切换月份/日期不再发请求”。 */
function functionBody(text: string, name: string): string {
  const start = text.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`缺少函数 ${name}`)
  const open = text.indexOf('{', start)
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(open, index + 1)
    }
  }
  throw new Error(`函数 ${name} 未闭合`)
}

const calendar = source('../components/ProjectCalendarSearch.vue')
const page = source('../views/ProjectsPage.vue')
const zh = json('../i18n/projects.zh-CN.json')
const en = json('../i18n/projects.en-US.json')
const zhCalendar = zh.calendar as Record<string, unknown>
const enCalendar = en.calendar as Record<string, unknown>
const CALENDAR_KEYS = ['label', 'previousMonth', 'nextMonth', 'selectedDate', 'clearDate', 'dayLabel', 'dayCount', 'truncated']

/** 锁定 r44 策划页拍摄日历：复用灵感库日历视觉与农历数据、无跳转面板/全部日期，页面本地计数与分页。 */
describe('策划页拍摄日历组件', () => {
  it('复用灵感库日历的网格/农历/节日数据，按实际周数计算紧凑高度并标记 6 周月份', () => {
    expect(calendar).toContain("from '../galleryCalendar'")
    for (const name of ['galleryCalendarDays', 'galleryCalendarWeekCount', 'galleryChinaDay', 'galleryMonthLabel', 'galleryWeekdayLabels', 'shiftGalleryMonth']) {
      expect(calendar, name).toContain(name)
    }
    expect(calendar).toContain("import { galleryDaySubLabel, galleryLunarDayLabel } from '../galleryLunar'")
    expect(calendar).toContain("import { formatProjectDay } from '../projects/projectCalendar'")
    expect(calendar).toContain('const calendar = computed(() => galleryCalendarDays(props.month))')
    expect(calendar).toContain('const calendarWeeks = computed(() => galleryCalendarWeekCount(props.month))')
    expect(calendar).toContain('const today = galleryChinaDay()')
    expect(calendar).toContain('const weekdays = computed(() => galleryWeekdayLabels(locale.value))')
    expect(calendar).toContain('const monthLabel = computed(() => galleryMonthLabel(props.month, locale.value))')
    expect(calendar).toContain('const visibleCalendar = computed(() => calendar.value.slice(0, calendarWeeks.value * 7))')
    expect(calendar).toContain("'is-compact': calendarWeeks >= 6")
    // 普通日期显示农历日，传统节日优先且只显示节日名；标题和读屏完整节日名分别复用灵感库键。
    expect(calendar).toContain('const sub = galleryDaySubLabel(day)')
    expect(calendar).toContain("if (sub.kind === 'festival') return t(`gallery.library.festivals.${sub.festival}`)")
    expect(calendar).toContain('return galleryLunarDayLabel(sub.day, locale.value)')
    expect(calendar).toContain("if (sub.kind === 'festival') return t(`gallery.library.festivalNames.${sub.festival}`)")
    // 日历时按当月周数计算高度：移动端 28px 行高，桌面 ≥701px 为 34px，把空间留给策划卡片。
    expect(calendar).toContain('--calendar-row: 28px;')
    expect(calendar).toContain('--calendar-row: 34px;')
    expect(calendar).toContain('height: calc(var(--calendar-heading) + var(--calendar-week) + var(--calendar-row) * var(--calendar-weeks, 6) + var(--calendar-pad-y) * 2 + 4px);')
    expect(calendar).toContain(':style="{ \'--calendar-weeks\': calendarWeeks }"')
    expect(calendar).toContain('@media (max-width: 700px)')
    expect(calendar).toContain('@media (min-width: 701px)')
    expect(calendar).toContain('--calendar-weeks')
  })

  it('不提供“全部日期”与年月跳转面板，组件自身不请求接口', () => {
    expect(calendar).not.toContain('allDates')
    expect(calendar).not.toContain('全部日期')
    expect(calendar).not.toContain('function clearDate(')
    expect(calendar).not.toContain('Teleport')
    expect(calendar).not.toContain('jumpOpen')
    expect(calendar).not.toContain('calendar-jump')
    expect(calendar).not.toContain("from '../api/client'")
    expect(calendar).not.toContain('api.projects')
    expect(calendar).not.toContain('api.notifications')
    // 清空日期由页面的日期胶囊承担；组件只回传空字符串让页面清除。
    expect(calendar).not.toContain('clearDate')
  })

  it('每日数量以底部胶囊显示；再次点击已选日回传空字符串，切月只 emit 月份', () => {
    expect(calendar).toContain('const props = defineProps<{')
    expect(calendar).toContain('month: string')
    expect(calendar).toContain('selectedDate?: string')
    expect(calendar).toContain('counts?: Record<string, number>')
    expect(calendar).toContain('loading?: boolean')
    expect(calendar).toContain("'update:month': [value: string]")
    expect(calendar).toContain("'update:selectedDate': [value: string]")
    expect(calendar).toContain('return props.counts?.[day] || 0')
    expect(calendar).toContain('<small v-if="dayCount(day)" class="project-calendar-day-count">{{ number(dayCount(day)) }}</small>')
    expect(calendar).toContain(':class="{ today: day === today, selected: selectedDate === day }"')
    expect(calendar).toContain(':aria-pressed="selectedDate === day"')
    expect(calendar).toContain(':aria-label="dayLabel(day)"')
    expect(calendar).toContain("t('projects.calendar.dayCount', { count: number(count) }, count)")
    expect(calendar).toContain("emit('update:selectedDate', props.selectedDate === day ? '' : day)")
    expect(calendar).toContain('if (!day) return')
    expect(calendar).toContain("emit('update:month', shiftGalleryMonth(props.month, delta))")
    expect(calendar).toContain("'is-loading': loading")
    expect(calendar).toContain(':aria-busy="loading"')
    expect(calendar).toContain('data-content-zoom-ignore')
    // 组件模板与脚本不硬编码中文文案（农历/节日名来自 gallery 命名空间）。
    const code = calendar.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/[\u4e00-\u9fff]/)
  })
})

describe('策划页拍摄日历接入', () => {
  it('按搜索词全量拉取（100 条/页、最多 20 页），超限由 truncated 提示', () => {
    expect(page).toContain("import ProjectCalendarSearch from '../components/ProjectCalendarSearch.vue'")
    expect(page).toContain("import { galleryChinaDay, galleryMonthOf } from '../galleryCalendar'")
    expect(page).toContain("import { filterProjects, formatProjectDay, PROJECT_LOAD_MAX_PAGES, PROJECT_LOAD_PAGE_SIZE, projectCalendarCounts, projectShotStatusCounts } from '../projects/projectCalendar'")
    expect(page).toContain('async function loadProjects()')
    expect(page).toContain('for (let pageNumber = 1; pageNumber <= PROJECT_LOAD_MAX_PAGES; pageNumber += 1)')
    expect(page).toContain("const result = await api.projects(pageNumber, PROJECT_LOAD_PAGE_SIZE, query.value, '', '')")
    expect(page).toContain('if (items.length < PROJECT_LOAD_PAGE_SIZE || collected.length >= resultTotal) break')
    expect(page).toContain('truncated.value = collected.length < expectedTotal')
    expect(page).toContain("const truncatedNotice = computed(() => t('projects.calendar.truncated', { max: number(PROJECT_LOAD_MAX_PAGES * PROJECT_LOAD_PAGE_SIZE) }))")
    expect(page).toContain('<p v-if="truncated" class="project-list-note" role="status">{{ truncatedNotice }}</p>')
    // 状态计数与日历计数都来自按搜索词拉取的全部策划；日历数量不受状态/日期筛选影响。
    expect(page).toContain('const shotStatusCounts = computed(() => projectShotStatusCounts(allProjects.value))')
    expect(page).toContain('const calendarCounts = computed(() => projectCalendarCounts(allProjects.value))')
    expect(page).toContain('const filteredProjects = computed(() => filterProjects(allProjects.value, { status: activeShotStatus.value, day: selectedDate.value }))')
    // 全量拉取不含 status 服务端过滤，搜索词直接传入接口。
    expect(page).not.toContain('api.projects(pageNumber, PROJECT_LOAD_PAGE_SIZE, query.value, activeShotStatus.value')
  })

  it('筛选、分页与切月/选日都在本地完成：切换回第 1 页但不重新请求；删除/完成勾选后重新全量加载', () => {
    expect(page).toContain('const page = ref(1)')
    expect(page).toContain('const pageSize = 20')
    expect(page).toContain('const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))')
    expect(page).toContain('const records = computed(() => filteredProjects.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize))')
    expect(page).toContain('const currentPage = computed(() => Math.min(page.value, pageCount.value))')
    expect(page).toContain('class="projects-pagination"')
    expect(page).toContain('@click="goToPage(currentPage - 1)"')
    expect(page).toContain('@click="goToPage(currentPage + 1)"')
    expect(page).toContain('watch(activeShotStatus, () => resetPage())')
    expect(page).toContain('watch(pageCount, count => { if (page.value > count) page.value = count })')
    // 重置页码、跳页、切月和选日函数内均不调用加载接口。
    for (const name of ['resetPage', 'goToPage', 'changeCalendarMonth', 'changeSelectedDate', 'clearSelectedDate']) {
      const body = functionBody(page, name)
      expect(body, name).not.toContain('loadProjects')
      expect(body, name).not.toContain('api.')
    }
    const monthBody = functionBody(page, 'changeCalendarMonth')
    expect(monthBody).toContain('calendarMonth.value = month')
    expect(monthBody).toContain('selectedDate.value && selectedDate.value.slice(0, 7) !== month')
    expect(monthBody).toContain("selectedDate.value = ''")
    expect(monthBody).toContain('resetPage()')
    const dateBody = functionBody(page, 'changeSelectedDate')
    expect(dateBody).toContain('selectedDate.value = day')
    expect(dateBody).toContain('resetPage()')
    const clearBody = functionBody(page, 'clearSelectedDate')
    expect(clearBody).toContain("selectedDate.value = ''")
    expect(clearBody).toContain('resetPage()')

    // 搜索词变化：先回第 1 页、淘汰在途旧查询，250ms 防抖后按新词全量重拉。
    const queryWatch = page.slice(page.indexOf('watch(query, () => {'), page.indexOf('watch(activeShotStatus'))
    expect(queryWatch).toContain('resetPage()')
    expect(queryWatch).toContain('loadGeneration += 1')
    expect(queryWatch).toContain('window.setTimeout(() => { searchTimer = undefined; void loadProjects() }, 250)')
    expect(functionBody(page, 'removeProject')).toContain('await loadProjects()')
    expect(functionBody(page, 'toggleShotCompletion')).toContain('await loadProjects()')
  })

  it('模板顺序为标题 → 搜索 → 日历 → 日期胶囊 → 状态筛选 → 列表/分页，日期与月份受控绑定', () => {
    const markers = [
      'class="projects-heading"',
      'class="projects-search"',
      'class="projects-calendar"',
      'class="project-date-filter"',
      'class="project-status-filters"',
      'class="project-list-note"',
      'class="projects-grid"',
      'class="projects-pagination"',
    ]
    const positions = markers.map(marker => page.indexOf(marker))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect([...positions].sort((first, second) => first - second)).toEqual(positions)
    expect(page).toContain(':month="calendarMonth"')
    expect(page).toContain(':selected-date="selectedDate"')
    expect(page).toContain(':counts="calendarCounts"')
    expect(page).toContain(':loading="loading"')
    expect(page).toContain('@update:month="changeCalendarMonth"')
    expect(page).toContain('@update:selected-date="changeSelectedDate"')
    expect(page).toContain('class="project-date-chip"')
    expect(page).toContain("t('projects.calendar.clearDate', { date: selectedDateLabel })")
    expect(page).toContain("t('projects.calendar.selectedDate', { date: selectedDateLabel })")
    expect(page).toContain("const selectedDateLabel = computed(() => selectedDate.value ? formatProjectDay(selectedDate.value, locale.value) : '')")
    // 日历默认当前北京时间月份；无日期筛选时不显示日期胶囊。
    expect(page).toContain('const calendarMonth = ref(galleryMonthOf(galleryChinaDay()))')
    expect(page).toContain("const selectedDate = ref('')")
    expect(page).toContain("const activeShotStatus = ref<ProjectShotStatus | ''>('')")
    expect(page).toContain('<div v-if="selectedDate" class="project-date-filter">')
  })

  it('projects.calendar 八个新键中英文键集合一致、值非空，模板占位符双语齐全', () => {
    expect(Object.keys(zhCalendar).sort()).toEqual([...CALENDAR_KEYS].sort())
    expect(Object.keys(enCalendar).sort()).toEqual([...CALENDAR_KEYS].sort())
    for (const key of CALENDAR_KEYS) {
      expect(typeof zhCalendar[key] === 'string' && String(zhCalendar[key]).trim().length > 0, `zh ${key}`).toBe(true)
      expect(typeof enCalendar[key] === 'string' && String(enCalendar[key]).trim().length > 0, `en ${key}`).toBe(true)
    }
    expect(String(zhCalendar.selectedDate)).toContain('{date}')
    expect(String(enCalendar.selectedDate)).toContain('{date}')
    expect(String(zhCalendar.clearDate)).toContain('{date}')
    expect(String(enCalendar.clearDate)).toContain('{date}')
    expect(String(zhCalendar.dayLabel)).toContain('{date}')
    expect(String(enCalendar.dayLabel)).toContain('{date}')
    expect(String(zhCalendar.dayLabel)).toContain('{count}')
    expect(String(enCalendar.dayLabel)).toContain('{count}')
    expect(String(zhCalendar.dayCount)).toContain('{count}')
    expect(String(enCalendar.dayCount)).toContain('{count}')
    expect(String(zhCalendar.truncated)).toContain('{max}')
    expect(String(enCalendar.truncated)).toContain('{max}')
    // 英文数量文案保留单复数形式。
    expect(String(enCalendar.dayCount)).toContain('|')
  })

  it('r63：标题居中且无右侧图标，搜索常驻缩小，状态色点更醒目，卡片和底栏进一步压缩并保留 44px 菜单点击区', () => {
    expect(page).toContain('.projects-heading { position: relative; }')
    expect(page).toContain('.projects-heading h1 { position: absolute; top: 50%; left: 50%; max-width: calc(100% - 96px);')
    expect(page).not.toContain('projects-heading-actions')
    expect(page).not.toContain('projects-icon-button')
    expect(page).toContain('<div class="projects-search"><el-input v-model="query" clearable')
    expect(page).toContain('.projects-search :deep(.el-input__wrapper) { min-height: 40px;')
    expect(page).toContain('.project-status-dot { flex: 0 0 auto; width: 9px; height: 9px;')
    expect(page).toContain('.projects-grid { grid-template-columns: 1fr; gap: 12px; }')
    expect(page).toContain('.project-card { padding: 12px; gap: 12px; border-radius: var(--radius-card); }')
    expect(page).toContain('.project-card-link strong { font-size: 15.5px; line-height: 1.25; }')
    expect(page).toContain('.project-card-menu { margin: -8px -6px -8px 0; }')
    expect(page).toContain('.project-card-menu :deep(.el-button) { width: 44px; height: 44px;')
    expect(page).toContain('.project-card-footer { min-height: 24px; gap: 6px; margin-top: 6px; }')
    expect(page).toContain('.project-card-start { min-height: 22px; gap: 3px; font-size: 10.5px; }')
  })
})
