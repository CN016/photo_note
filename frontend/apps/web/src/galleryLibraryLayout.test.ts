import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('灵感库精简布局、常驻搜索与日历检索', () => {
  it('移除顶部标题与子菜单，日历检索常驻在搜索面板之前，项目/存图工具保留在底部', () => {
    const page = source('./views/GalleryPage.vue')
    expect(page).not.toContain('gallery-intro')
    expect(page).not.toContain('gallery-subnav')
    expect(page).not.toContain('gallery.listSection')
    expect(page).not.toContain('gallery.statisticsSection')
    expect(page).not.toContain('to="/scripts"')
    expect(page).toContain('<h1 class="sr-only">{{ t(\'gallery.title\') }}</h1>')
    expect(page).toContain('<InspirationCalendarSearch v-model:filters="libraryFilters" v-model:month="calendarMonth" :revision="libraryRevision" />')
    expect(page).toContain(':revision="libraryRevision"')
    expect(page.indexOf('<InspirationCalendarSearch')).toBeLessThan(page.indexOf('<GallerySearchPanel'))
    expect(page.indexOf('<GallerySearchPanel')).toBeLessThan(page.indexOf('<InspirationLibraryTools'))
    expect(page).toContain('v-model:month="calendarMonth"')
  })

  it('搜索面板移除独立文本条件页签，文本搜索通过工具栏放大镜展开并与其他条件同时生效', () => {
    const panel = source('./components/GallerySearchPanel.vue')
    expect(panel).not.toContain('conditionText')
    expect(panel).not.toContain("kind: 'text'")
    expect(panel).not.toContain('modelValue.kind === \'text\'')
    // r42：Search 图标改为首页工具栏的放大镜按钮图标，不再是常驻的文本条件页签图标。
    expect(panel).toContain("import { CollectionTag, Operation, Search, User } from '@element-plus/icons-vue'")
    expect(panel).toContain('class="gallery-search-toggle"')
    expect(panel).toMatch(/<el-icon aria-hidden="true"><Search \/><\/el-icon>/)
    expect(panel).toContain('<template v-if="!hideSearch && searchExpanded">')
    expect(panel).toMatch(/<div class="gallery-condition-body text-condition">\s*<el-input/)
    expect(panel).toContain('switchGallerySearchKind(props.modelValue, kind)')
    expect(panel).toContain('repeat(3, 40px)')
    expect(panel).toContain('repeat(3, 38px)')
    expect(panel).toContain("kind: 'color' as const")
    expect(panel).toContain("kind: 'tags' as const")
    expect(panel).toContain("kind: 'people' as const")
  })

  it('顶部日历固定整体高度并按实际周数铺满，保留月份切换、每日数量和点击筛选', () => {
    const calendar = source('./components/InspirationCalendarSearch.vue')
    expect(calendar).toContain('galleryCalendarDaysUntil')
    expect(calendar).toContain('galleryCalendarWeekCount')
    expect(calendar).toContain('visibleCalendar')
    expect(calendar).toContain('api.inspirationBrowseSummary')
    expect(calendar).toContain('grid-template-rows: repeat(var(--calendar-weeks, 6), minmax(0, 1fr))')
    expect(calendar).not.toContain('grid-template-rows: repeat(6, var(--calendar-row))')
    expect(calendar).toContain('height: 272px;')
    expect(calendar).toContain('height: 348px;')
    expect(calendar).toContain('dayCount(day, page.key)')
    expect(calendar).toContain('selectedDate === day')
    expect(calendar).toContain('emit(\'update:filters\', { ...props.filters, date_from: value, date_to: value })')
    expect(calendar).toContain('const target = galleryClampMonth(shiftGalleryMonth(effectiveMonth.value, delta), today.value)')
    expect(calendar).toContain("if (target !== effectiveMonth.value) emit('update:month', target)")
    // r42：移除“全部日期”按钮与 clearDate，日历下方不再有整行快捷清除入口。
    expect(calendar).not.toContain('allDates')
    expect(calendar).not.toContain('calendar-search-all-dates')
    expect(calendar).not.toContain('function clearDate(')
    expect(calendar).toContain("t('gallery.library.previousMonth')")
    expect(calendar).toContain("t('gallery.library.nextMonth')")
    // 日历检索是顶部常驻区域，不由条件页签或展开状态控制显示。
    expect(calendar).not.toMatch(/<section[^>]*v-if=/)
  })

  it('收紧三处空白：顶部与悬浮菜单同行、日历底部不留整行、结果行紧凑', () => {
    const styles = source('./style.css')
    const page = source('./views/GalleryPage.vue')
    const search = source('./components/GallerySearchPanel.vue')
    const calendar = source('./components/InspirationCalendarSearch.vue')
    // 顶部：移动端日历上移到悬浮菜单同一行；r42 起年月标题居中，不再为悬浮菜单预留左侧 44px。
    expect(styles).toContain('#app:has(.gallery-workspace) .gallery-main')
    expect(styles).toContain('padding-top: calc(env(safe-area-inset-top) + 4px) !important;')
    expect(styles).toContain('#app:has(.gallery-workspace) .mobile-list-menu-trigger')
    expect(styles).toContain('top: calc(env(safe-area-inset-top) + 4px);')
    expect(styles).not.toContain('#app:has(.mobile-list-menu-trigger) .calendar-search-heading')
    expect(styles).not.toContain('padding-left: 44px;')
    expect(calendar).toContain('.calendar-search-heading { display: flex; flex: 0 0 28px; align-items: center; justify-content: center;')
    // 日历：5 周月份不再渲染第 6 行；4～6 行等分固定高度，卡片底边与搜索面板间距收紧。
    expect(calendar).toContain('flex: 1 1 0')
    expect(calendar).toContain('margin: 0 0 4px;')
    expect(search).toContain('margin-top: 4px;')
    // 结果行：r42 收紧为桌面 6px 上下外边距、移动端 28px 高与 2px/3px 外边距，排序按钮高度收至 28px。
    expect(page).toContain('.gallery-meta { justify-content: space-between; margin: 6px 0 6px; }')
    expect(page).toContain('.gallery-meta { margin: 2px 0 3px; min-height: 28px; }')
    expect(page).toContain('.gallery-sort-button { min-height: 28px; padding-inline: 4px; }')
    expect(page).not.toContain('.gallery-meta { margin: 2px 0 4px; }')
    expect(page).not.toContain('.gallery-sort-button { min-height: 32px; padding-inline: 4px; }')
    // 结果行上移后，移动端图库滚动滑块下移到图片区域，避免覆盖排序箭头。
    expect(page).toContain('.gallery-side-nav { top: max(52%, 424px); right: 2px; }')
    expect(page).toContain('@media (max-width: 768px) and (max-height: 639px)')
  })

  it('底部工具移除日历视图，仅保留存图目标、热力图与项目筛选', () => {
    const tools = source('./components/InspirationLibraryTools.vue')
    const template = tools.slice(tools.indexOf('<template>'), tools.lastIndexOf('</template>') + '</template>'.length)
    expect(template).not.toContain('library-calendar')
    expect(template).not.toContain('calendar-day')
    expect(template).not.toContain('library-tabs')
    expect(template).not.toContain('changeMonth')
    expect(template).toContain('project-filter-title')
    expect(template).toContain('gallery.library.projects')
    expect(template).toContain('library-selection')
    expect(template).toContain('activity-grid')
    expect(template).toContain('@click="selectDay(day)"')
    expect(tools).toContain("emit('update:month'")
  })

  it('热力图与顶部日历共用今天上限：年份不能超过今年，未来日期保留空位且不能筛选', () => {
    const tools = source('./components/InspirationLibraryTools.vue')
    expect(tools).toContain("import { galleryChinaDay, galleryDayAllowed, galleryMonthRangeUntil } from '../galleryCalendar'")
    expect(tools).toContain('const today = ref(galleryChinaDay())')
    expect(tools).toContain('const currentYear = computed(() => Number(today.value.slice(0, 4)))')
    expect(tools).toContain(':max="currentYear"')
    expect(tools).toContain('.map(day => (galleryDayAllowed(day, today.value) ? day : \'\'))')
    expect(tools).toContain('const monthRange = computed(() => galleryMonthRangeUntil(props.month, today.value))')
    expect(tools).toContain('if (!galleryDayAllowed(day, today.value)) return')
    expect(tools).toContain('Math.min(restoredYear, currentYear.value)')
    expect(tools).toContain('watch(currentYear, latest => { if (year.value > latest) year.value = latest })')
  })

  it('移动端底栏按 r44 图二参考改为悬浮胶囊（距底 10px + 安全区），不保留旧的 2px/18px 定位', () => {
    const theme = source('./swiftui-theme.css')
    expect(theme).toContain('bottom: calc(10px + env(safe-area-inset-bottom)) !important;')
    expect(theme).not.toContain('bottom: calc(2px + env(safe-area-inset-bottom)) !important;')
    expect(theme).not.toContain('bottom: calc(18px + env(safe-area-inset-bottom)) !important;')
    expect(theme).toContain('border-radius: 32px !important;')
  })

  it('图库快照与日历月份一起恢复，项目筛选跟随顶部月份', () => {
    const navigation = source('./context-menu/galleryNavigation.ts')
    expect(navigation).toContain('calendarMonth: string')
    expect(navigation).toContain('tools: { year: number }')
    const page = source('./views/GalleryPage.vue')
    expect(page).toContain('calendarMonth: calendarMonth.value')
    expect(page).toContain('calendarMonth.value = galleryClampMonth(galleryMonthOf(saved.calendarMonth || today), today)')
    expect(page).toContain('galleryDayAllowed(restoredFilters.date_from, today)')
    expect(page).toContain('galleryDayAllowed(restoredFilters.date_to, today)')
    expect(page).toContain('<InspirationLibraryTools ref="libraryTools" v-model:filters="libraryFilters" v-model:month="calendarMonth" :revision="libraryRevision" />')
  })

  it('文本/条件防抖计时器触发后复位，切换色系不会沿用旧节流状态', () => {
    const page = source('./views/GalleryPage.vue')
    expect(page).toMatch(/searchTimer = window\.setTimeout\(\(\) => \{\s*searchTimer = undefined\s*void loadPage\(1\)\s*\}, 220\)/)
    expect(page).toContain('与色系共用同一个防抖计时器')
  })
})
