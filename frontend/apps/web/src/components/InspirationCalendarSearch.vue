<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Aim, ArrowDown, ArrowLeft, ArrowRight, Close } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { InspirationDay, InspirationFacet, InspirationGoalStatus, InspirationLibraryFilters } from '../api/types'
import { useAuthStore } from '../stores/auth'
import {
  galleryCalendarDaysUntil,
  galleryCalendarWeekCount,
  galleryChinaDay,
  galleryClampMonth,
  galleryDayAllowed,
  galleryMonthAllowed,
  galleryMonthLabel,
  galleryMonthName,
  galleryMonthRangeUntil,
  gallerySelectedDay,
  galleryWeekdayLabels,
  galleryYearAllowed,
  shiftGalleryMonth,
} from '../galleryCalendar'
import { galleryDaySubLabel, galleryLunarDayLabel } from '../galleryLunar'
import { galleryDayGoalView, galleryGoalFocusDay, type GalleryDayGoalView } from '../galleryGoalLinkage'

/**
 * 灵感库顶部常驻日历检索：整体固定高度，按当月实际周数（4～6 行）铺满，不保留整行空白；
 * 月份切换（箭头或日期网格左右滑）、今天/选中态与每日图片数量保留。
 * 点击某天写入 date_from/date_to，与文本搜索、色系/标签/人数及项目条件同时生效（AND）。
 */
const props = defineProps<{
  filters: InspirationLibraryFilters
  month: string
  revision?: number
}>()
const emit = defineEmits<{
  'update:filters': [value: InspirationLibraryFilters]
  'update:month': [value: string]
}>()
const { t, locale } = useI18n()
const auth = useAuthStore()
const today = ref(galleryChinaDay())
type MonthSummary = Awaited<ReturnType<typeof api.inspirationBrowseSummary>>
/** 主日历按月份缓存的每日图片数量；当前月与相邻月共用，翻页滑入的月份可立即显示数量。 */
const monthSummaries = ref<Record<string, MonthSummary>>({})
const monthSummaryVersions = new Map<string, number>()
/** 存图目标活动按年份缓存：切月复用同一年数据，跨年才请求新年度，避免为每个日期格单独取数。 */
const activityByYear = ref<Record<number, InspirationGoalStatus>>({})
const activityVersions = new Map<number, number>()
const activityInflight = new Map<number, Promise<void>>()
/** 目标弹窗只编辑服务端目标；目标进度始终来自活动接口的历史存图计数。 */
const goalOpen = ref(false)
const goalSaving = ref(false)
const goalError = ref('')
const goalDraft = ref({ enabled: false, target: 5, reminder_time: '20:00' })
let activityEpoch = 0
/** 跳转面板所选月份的每日图片数量；与主日历分开缓存，避免跨月或迟到响应串数据。 */
const jumpSummary = ref<Record<string, InspirationFacet[]>>({})
/** 当前跳转面板数量对应的月份；同月刷新保留旧徽标，切月才清空，避免每 30 秒闪烁。 */
const jumpSummaryMonth = ref('')
const loading = ref(false)
const error = ref('')
const jumpCountsLoading = ref(false)
const jumpCountsError = ref('')
/** 年月日跳转面板：day 为日期网格，month 为 12 个月，year 为 12 年分页；jumpYear/jumpMonth 为面板当前选择。 */
type JumpMode = 'day' | 'month' | 'year'
const jumpOpen = ref(false)
const jumpMode = ref<JumpMode>('day')
const jumpYear = ref(Number(props.month.slice(0, 4)))
const jumpMonth = ref(Number(props.month.slice(5, 7)))
const yearPage = ref(1900)
const jumpPosition = ref({ top: 0, left: 12, width: 340 })
const monthTrigger = ref<HTMLButtonElement | null>(null)
const jumpPanel = ref<HTMLElement | null>(null)
let requestVersion = 0
let jumpRequestVersion = 0
let timer: number | undefined

const currentMonth = computed(() => today.value.slice(0, 7))
const currentYear = computed(() => Number(today.value.slice(0, 4)))
const currentMonthNumber = computed(() => Number(today.value.slice(5, 7)))
/** 当前允许浏览的最晚月份；传入未来月份时立即收口，随后由 watch 回写父页面。 */
const effectiveMonth = computed(() => galleryClampMonth(props.month, today.value))
const effectiveYear = computed(() => Number(effectiveMonth.value.slice(0, 4)))
const monthRange = computed(() => galleryMonthRangeUntil(effectiveMonth.value, today.value))
/** 当月实际周数；日期网格只渲染这些周，并让各行等分固定高度，5 周月份不再留出第 6 行空白。 */
const calendarWeeks = computed(() => galleryCalendarWeekCount(effectiveMonth.value))
const weekdays = computed(() => galleryWeekdayLabels(locale.value))
const monthLabel = computed(() => galleryMonthLabel(effectiveMonth.value, locale.value))
/** 当前月份已是可浏览的最后一个月；下月箭头禁用，避免进入尚未发生的月份。 */
const canNextMonth = computed(() => effectiveMonth.value < currentMonth.value)
/** 与策划脚本翻页一致的页间距、切换时长和手势阈值。 */
const CALENDAR_PAGE_GAP = 12
const CALENDAR_PAGE_TRANSITION_MS = 320
const CALENDAR_SWIPE_MIN_START = 10
const CALENDAR_SWIPE_THRESHOLD_RATIO = 0.18
const CALENDAR_SWIPE_VELOCITY = 0.38
const calendarViewport = ref<HTMLElement | null>(null)
const calendarPageWidth = ref(0)
/** 翻页只在手势/过渡期间临时挂载相邻月份；静止时只渲染当前月，DOM、读屏与既有查询都不受其它月份干扰。 */
const calendarPagesExpanded = ref(false)
const calendarDragging = ref(false)
const calendarPagerAnimate = ref(true)
const calendarTrackOffset = ref(0)
const calendarTurning = ref(false)
let calendarTurnDelta: -1 | 0 | 1 = 0
let calendarTurnTimer: number | undefined
let calendarViewportObserver: ResizeObserver | null = null
const monthDayFacets = computed(() => {
  const maps: Record<string, Map<string, InspirationFacet>> = {}
  for (const [month, value] of Object.entries(monthSummaries.value)) maps[month] = new Map((value.days || []).map(day => [day.key, day]))
  return maps
})
const activityDayMaps = computed(() => {
  const maps: Record<number, Map<string, InspirationDay>> = {}
  for (const [year, status] of Object.entries(activityByYear.value)) maps[Number(year)] = new Map((status.days || []).map(day => [day.day, day]))
  return maps
})
const jumpDayFacets = computed(() => new Map((jumpSummary.value.days || []).map(day => [day.key, day])))
const selectedDate = computed(() => gallerySelectedDay(props.filters))
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const goalNumber = (value: number) => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
/** 日历徽标不插入千分位：4 位数在窄格里省出一位宽度，避免挤压农历；读屏/悬浮提示仍用完整格式化数字。 */
const badgeNumber = (value: number) => new Intl.NumberFormat(locale.value, { useGrouping: false }).format(value)
const jumpMonthKey = computed(() => `${jumpYear.value}-${String(jumpMonth.value).padStart(2, '0')}`)
/** 跳转面板的日期网格：隐藏未来日期和未来月份，并按实际周数收起面板底部空白。 */
const jumpCalendar = computed(() => galleryCalendarDaysUntil(jumpMonthKey.value, today.value))
const jumpWeeks = computed(() => galleryCalendarWeekCount(jumpMonthKey.value))
const jumpVisibleCalendar = computed(() => jumpCalendar.value.slice(0, jumpWeeks.value * 7))
const jumpYears = computed(() => Array.from({ length: 12 }, (_, index) => yearPage.value + index).filter(year => galleryYearAllowed(year, today.value)))
const jumpYearRange = computed(() => ({ from: yearPage.value, to: Math.min(yearPage.value + 11, currentYear.value) }))
const canPreviousYears = computed(() => yearPage.value > 1900)
const canNextYears = computed(() => yearPage.value + 12 <= currentYear.value)
/** 当前面板年份可选的月份：往年可选全部 12 个月，今年只到当前月，未来月份不渲染。 */
const jumpMonths = computed(() => Array.from({ length: 12 }, (_, index) => index + 1)
  .filter(month => jumpYear.value < currentYear.value || month <= currentMonthNumber.value))

/**
 * 主日历当前渲染的月份页：静止时只有当前月；横向翻页开始时加入上一月与（存在时的）下一月。
 * 每页按自己的周数使用 4～6 行布局和 is-compact 字号，避免 6 周与 5 周月份互相挤压。
 */
const calendarPages = computed(() => {
  const months = calendarPagesExpanded.value
    ? [shiftGalleryMonth(effectiveMonth.value, -1), effectiveMonth.value, ...(canNextMonth.value ? [shiftGalleryMonth(effectiveMonth.value, 1)] : [])]
    : [effectiveMonth.value]
  return months.map(key => {
    const weeks = galleryCalendarWeekCount(key)
    return {
      key,
      weeks,
      compact: weeks >= 6,
      visibleCalendar: galleryCalendarDaysUntil(key, today.value).slice(0, weeks * 7),
    }
  })
})
const calendarPageIndex = computed(() => Math.max(0, calendarPages.value.findIndex(page => page.key === effectiveMonth.value)))
/** 轨道位移 = 当前页在轨道中的位置 + 手势/过渡偏移；项目脚本翻页使用同一 translate3d 公式。 */
const calendarTrackStyle = computed(() => ({
  transform: `translate3d(${-(calendarPageIndex.value * (calendarPageWidth.value + CALENDAR_PAGE_GAP)) + calendarTrackOffset.value}px, 0, 0)`,
}))

/** 主日历按月份读取当前图片汇总：只作为活动行缺失时的兼容回退，不再单独驱动目标或徽标口径。 */
function dayCount(day: string, month = effectiveMonth.value): number {
  return monthDayFacets.value[month]?.get(day)?.count || 0
}

/** 单个日期的目标活动记录；按页面月份取对应年份，切月时不会串用其它年份的目标。 */
function dayActivity(day: string, month: string): InspirationDay | undefined {
  return activityDayMaps.value[Number(month.slice(0, 4))]?.get(day)
}

/**
 * 取某日的目标设置上下文：目标按年份读取，只有该年活动已加载后才启用当前目标回退，
 * 避免活动尚未返回时目标胶囊已有目标、日期格却没有进度线。优先用今天年份的目标设置，
 * 这样保存目标后即使正在浏览往年，也能立即更新全局目标的回退值。
 */
function goalSettingsFor(month: string): InspirationGoalStatus['goal'] | undefined {
  const year = Number(month.slice(0, 4))
  if (!activityByYear.value[year]) return undefined
  return activityByYear.value[currentYear.value]?.goal ?? activityByYear.value[year]?.goal
}

/**
 * 单日目标解析入口：日期格徽标、目标胶囊、每日细线、读屏说明与跳转面板统一调用该函数，
 * 不允许任一处自行读取 saved_count、target 或 browse-summary 后再拼装数字。
 * fallback 只在活动行缺失时用于旧数据兼容；跳转面板会传入它自己的月份汇总。
 */
function dayGoal(day: string, month: string, fallback = dayCount(day, month)): GalleryDayGoalView {
  return galleryDayGoalView(dayActivity(day, month), fallback, goalSettingsFor(month))
}

/** 日期格的统一存图次数；与目标胶囊分子、每日细线和跳转面板使用同一个解析结果。 */
function dayStoredCount(day: string, month: string): number {
  return dayGoal(day, month).saved
}

/** 日期是否有有效目标；优先历史快照，缺失时仅在当前目标启用时回退当前目标。 */
function dayTarget(day: string, month: string): number {
  return dayGoal(day, month).target
}

/** 当日是否完成目标；以统一存图次数与有效目标判断，删除图片不回减历史达标。 */
function dayGoalMet(day: string, month: string): boolean {
  return dayGoal(day, month).achieved
}

/** 日期格数量下方目标短线的静态比例，使用 CSS 变量绘制，不为每个日期创建额外 DOM 或动画。 */
function dayGoalStyle(day: string, month: string): Record<string, string> | undefined {
  const goal = dayGoal(day, month)
  if (!goal.target) return undefined
  return { '--goal-progress': `${goal.progress * 100}%` }
}

/** 读屏与悬浮提示附加的当日存图结果；存图次数与日期格徽标、目标胶囊分子完全一致。 */
function dayGoalLabel(day: string, month: string): string {
  const goal = dayGoal(day, month)
  if (!goal.target) return ''
  const goalText = t('gallery.library.dayGoal', { target: number(goal.target) })
  return `${t('gallery.library.goalDay', { count: number(goal.saved), goal: goalText })}${goal.achieved ? ` · ${t('gallery.library.achieved')}` : ''}`
}

/** 当日已有存图且尚未达标时才绘制目标短线；0% 空轨道和已达标日期不再画线。 */
function dayGoalInProgress(day: string, month: string): boolean {
  const goal = dayGoal(day, month)
  return goal.target > 0 && goal.saved > 0 && !goal.achieved
}

/** 跳转面板日期格与主日历共用同一活动行和目标口径；仅在活动行缺失时使用面板自己的图片汇总。 */
function jumpDayGoal(day: string): GalleryDayGoalView {
  const fallback = jumpDayFacets.value.get(day)?.count || 0
  return galleryDayGoalView(dayActivity(day, jumpMonthKey.value), fallback, goalSettingsFor(jumpMonthKey.value))
}

function jumpDayCount(day: string): number {
  return jumpDayGoal(day).saved
}

/** 目标胶囊跟随单日筛选；未选日期或区间筛选时明确指向今天，避免把不同作用域的数字并列展示。 */
const focusDay = computed(() => galleryGoalFocusDay(selectedDate.value, today.value))
const focusMonth = computed(() => focusDay.value.slice(0, 7))
const focusGoal = computed(() => dayGoal(focusDay.value, focusMonth.value))
const goalFocusStyle = computed(() => ({ '--goal-focus-progress': `${focusGoal.value.progress * 100}%` }))

/** 胶囊上的紧凑作用范围：今天、当前查看月份内的“21日”，或跨月时的“12/21”、跨年时的“26/12/21”。 */
const goalScopeLabel = computed(() => {
  const day = focusDay.value
  if (day === today.value) return t('gallery.library.today')
  const dayNumber = Number(day.slice(-2))
  if (day.slice(0, 7) === effectiveMonth.value) return t('gallery.library.goalSelectedDay', { day: dayNumber })
  const month = day.slice(5, 7)
  const year = day.slice(0, 4)
  return Number(year) === effectiveYear.value
    ? t('gallery.library.goalDateScope', { month, day: dayNumber })
    : t('gallery.library.goalDateScopeWithYear', { year: year.slice(-2), month, day: dayNumber })
})

/** 读屏/悬浮说明里的作用日期保留完整年月日；胶囊视觉上用紧凑日期，避免挤掉已存数字。 */
const goalScopeTitle = computed(() => {
  const day = focusDay.value
  if (day === today.value) return t('gallery.library.today')
  const dayNumber = Number(day.slice(-2))
  if (day.slice(0, 7) === effectiveMonth.value) return t('gallery.library.goalSelectedDay', { day: dayNumber })
  const options: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', timeZone: 'UTC' }
  if (day.slice(0, 4) !== String(effectiveYear.value)) options.year = 'numeric'
  return new Intl.DateTimeFormat(locale.value, options).format(new Date(`${day}T00:00:00Z`))
})

/** 目标胶囊的读屏与悬浮说明：同时给出作用日期、已存张数、目标与设置入口。 */
const goalTriggerLabel = computed(() => {
  const goal = focusGoal.value
  const scope = goalScopeTitle.value
  return goal.target > 0
    ? t('gallery.library.goalFocusTitle', { scope, saved: number(goal.saved), target: number(goal.target) })
    : t('gallery.library.goalFocusUntargeted', { scope, saved: number(goal.saved) })
})

/** 日期下方展示内容：传统节日优先且只显示节日；普通日期显示农历日，例如“二十”。 */
function daySubLabel(day: string): string {
  const sub = galleryDaySubLabel(day)
  if (!sub) return ''
  if (sub.kind === 'festival') return t(`gallery.library.festivals.${sub.festival}`)
  return galleryLunarDayLabel(sub.day, locale.value)
}

/** 供读屏与桌面悬浮提示使用的完整节日名（英文界面可见标签为短名，完整名在这里提供）。 */
function daySubTitle(day: string): string {
  const sub = galleryDaySubLabel(day)
  if (!sub) return ''
  if (sub.kind === 'festival') return t(`gallery.library.festivalNames.${sub.festival}`)
  return galleryLunarDayLabel(sub.day, locale.value)
}

function isFestivalDay(day: string): boolean {
  return galleryDaySubLabel(day)?.kind === 'festival'
}

function dayLabel(day: string, month = effectiveMonth.value): string {
  const sub = daySubTitle(day)
  const goal = dayGoalLabel(day, month)
  return `${day}${sub ? ` ${sub}` : ''} ${t('gallery.library.images', { count: number(dayStoredCount(day, month)) })}${goal ? ` · ${goal}` : ''}`
}

/** 跳转面板读屏标签同样使用统一存图次数与目标结果，不能沿用面板汇总另算一套数字。 */
function panelDayLabel(day: string): string {
  const sub = daySubTitle(day)
  const goal = dayGoalLabel(day, jumpMonthKey.value)
  return `${day}${sub ? ` ${sub}` : ''} ${t('gallery.library.images', { count: number(jumpDayCount(day)) })}${goal ? ` · ${goal}` : ''}`
}

/** 预取相邻月份的每日图片数量；失败不覆盖当前月错误态，真正进入该月时由 load 重试并显示错误。 */
async function loadMonthSummary(month: string): Promise<void> {
  const version = (monthSummaryVersions.get(month) ?? 0) + 1
  monthSummaryVersions.set(month, version)
  try {
    const range = galleryMonthRangeUntil(month, today.value)
    const result = await api.inspirationBrowseSummary(range.from, range.to)
    if (monthSummaryVersions.get(month) !== version) return
    monthSummaries.value = { ...monthSummaries.value, [month]: result }
  } catch { /* 相邻页数量预取失败只留空徽标；不影响当前月加载与翻页 */ }
}

/**
 * 读取某一年的存图目标与历史活动。活动行是日历存图次数、目标与进度的主口径；
 * 图片汇总单独缓存，仅在活动行缺失时兼容回退。切月只读缓存，跨年才取新年度；
 * 代次与空间代次共同淘汰迟到响应，旧账号数据不会写入新空间。
 */
function loadActivity(year: number, force = false): Promise<void> {
  if (!force && activityByYear.value[year]) return Promise.resolve()
  // 同一年的普通读取复用进行中的请求；强制刷新（保存/定时/页面刷新）仍启动新请求并升级代次。
  if (!force) {
    const pending = activityInflight.get(year)
    if (pending) return pending
  }
  const epoch = activityEpoch
  const version = (activityVersions.get(year) ?? 0) + 1
  activityVersions.set(year, version)
  const task = (async () => {
    try {
      const result = await api.inspirationActivity(year)
      if (epoch !== activityEpoch || activityVersions.get(year) !== version) return
      activityByYear.value = { ...activityByYear.value, [year]: result }
    } catch { /* 目标读取失败不覆盖已有缓存，也不遮挡日历图片数量；点击目标时再提示重试。 */ }
  })()
  activityInflight.set(year, task)
  void task.finally(() => { if (activityInflight.get(year) === task) activityInflight.delete(year) })
  return task
}

/** 定时器、页面数据刷新或跨日时只重取当前浏览年份；没有缓存时由 load() 的首取负责。 */
function refreshActivity(): void {
  if (activityByYear.value[effectiveYear.value]) void loadActivity(effectiveYear.value, true)
  // 浏览历史年份时，顶部目标仍可能跟随今天或另一个已选年份，不能只刷新当前查看年。
  if (currentYear.value !== effectiveYear.value && activityByYear.value[currentYear.value]) void loadActivity(currentYear.value, true)
  const selectedYear = selectedDate.value ? Number(selectedDate.value.slice(0, 4)) : 0
  if (selectedYear && selectedYear !== effectiveYear.value && selectedYear !== currentYear.value && activityByYear.value[selectedYear]) {
    void loadActivity(selectedYear, true)
  }
}

/** 为横向翻页提前准备上一月与下一月；已缓存月份不重复请求，revision/账号变化时由 watcher 清理缓存。 */
function ensureAdjacentSummaries(): void {
  const neighbors = [shiftGalleryMonth(effectiveMonth.value, -1)]
  if (canNextMonth.value) neighbors.push(shiftGalleryMonth(effectiveMonth.value, 1))
  for (const month of neighbors) {
    if (!monthSummaries.value[month]) void loadMonthSummary(month)
    // 跨年翻页时同步预取相邻年份目标，日期格滑入时即可显示进度细线。
    void loadActivity(Number(month.slice(0, 4)))
  }
}

/** 只刷新当前月份每天的图片数量；代次淘汰迟到响应，避免快速翻月串数据。 */
async function load(): Promise<void> {
  const version = ++requestVersion
  const month = effectiveMonth.value
  void loadActivity(effectiveYear.value)
  // 目标胶囊在没有选中日期时始终跟随今天；查看历史年份时也要准备今天年份的活动。
  void loadActivity(currentYear.value)
  if (selectedDate.value) void loadActivity(Number(selectedDate.value.slice(0, 4)))
  loading.value = true
  error.value = ''
  try {
    const result = await api.inspirationBrowseSummary(monthRange.value.from, monthRange.value.to)
    if (version !== requestVersion) return
    monthSummaries.value = { ...monthSummaries.value, [month]: result }
    ensureAdjacentSummaries()
  } catch {
    if (version === requestVersion) error.value = t('gallery.library.loadError')
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

/** 打开目标设置：缺少当前年度数据时先取一次；失败则留在日历并提示重试，不用默认值覆盖服务端目标。 */
async function openGoal(): Promise<void> {
  const epoch = activityEpoch
  const year = effectiveYear.value
  if (!activityByYear.value[year]) await loadActivity(year, true)
  if (epoch !== activityEpoch) return
  const status = activityByYear.value[year]
  if (!status) {
    ElMessage.error(t('gallery.library.loadError'))
    return
  }
  goalDraft.value = {
    enabled: status.goal.enabled,
    target: status.goal.target || 5,
    reminder_time: status.goal.reminder_time || '20:00',
  }
  goalError.value = ''
  goalOpen.value = true
}

/** 只提交用户明确保存的目标；成功后刷新当前年份和正在浏览年份，月历进度与每日细线一起更新。 */
async function saveGoal(): Promise<void> {
  const epoch = activityEpoch
  goalSaving.value = true
  goalError.value = ''
  try {
    await api.saveInspirationGoal(goalDraft.value)
    if (epoch !== activityEpoch) return
    goalOpen.value = false
    const years = new Set([Number(today.value.slice(0, 4)), effectiveYear.value])
    await Promise.all([...years].map(year => loadActivity(year, true)))
  } catch {
    if (epoch === activityEpoch) goalError.value = t('gallery.library.goalError')
  } finally {
    if (epoch === activityEpoch) goalSaving.value = false
  }
}

/**
 * 按跳转面板所选月份读取每日图片数量，只允许今天及更早的月份。
 * 切月时先清空旧月数量，再用独立请求代次淘汰迟到响应；失败保留重试入口，不阻塞选日。
 */
async function loadJumpSummary(): Promise<void> {
  const version = ++jumpRequestVersion
  const month = jumpMonthKey.value
  jumpCountsError.value = ''
  if (!jumpOpen.value || !galleryMonthAllowed(month, today.value)) {
    jumpSummary.value = {}
    jumpSummaryMonth.value = ''
    jumpCountsLoading.value = false
    return
  }
  // 切月时先清空旧月数量；同月刷新（定时器、revision、重试）保留当前徽标直到新结果返回。
  if (jumpSummaryMonth.value !== month) {
    jumpSummary.value = {}
    jumpSummaryMonth.value = month
  }
  jumpCountsLoading.value = true
  try {
    const range = galleryMonthRangeUntil(month, today.value)
    // 面板数量与主日历共用活动行；同时等待活动与图片汇总，避免先显示一套回退数字再切换为另一套。
    const [, result] = await Promise.all([
      loadActivity(Number(month.slice(0, 4))),
      api.inspirationBrowseSummary(range.from, range.to),
    ])
    if (version !== jumpRequestVersion) return
    jumpSummary.value = result
  } catch {
    if (version === jumpRequestVersion) jumpCountsError.value = t('gallery.library.loadError')
  } finally {
    if (version === jumpRequestVersion) jumpCountsLoading.value = false
  }
}

/** 重试数量请求；若重试按钮在成功后消失导致焦点落回 body，则把焦点移回面板内首个可用按钮。 */
async function retryJumpSummary(): Promise<void> {
  await loadJumpSummary()
  if (!jumpOpen.value) return
  await nextTick()
  if (!jumpPanel.value?.contains(document.activeElement)) focusJumpView()
}

function chooseMonth(delta: number): void {
  // 当前月已经是最后可浏览月份；即使收到迟到的点击或键盘触发，也不能再向前进入未来月份。
  if (delta > 0 && !canNextMonth.value) return
  const target = galleryClampMonth(shiftGalleryMonth(effectiveMonth.value, delta), today.value)
  if (target !== effectiveMonth.value) emit('update:month', target)
}

function selectDay(day: string): void {
  if (calendarTurning.value) return
  if (!galleryDayAllowed(day, today.value)) return
  const value = selectedDate.value === day ? undefined : day
  emit('update:filters', { ...props.filters, date_from: value, date_to: value })
}

/** 日历网格单指横滑翻月的方向锁定状态：纵向滚动、多指与 touchcancel 都立即中止。 */
interface CalendarSwipeGesture { identifier: number; startX: number; startY: number; axis: 'x' | 'y' | null; lastX: number; lastTime: number; velocity: number }
let calendarSwipeGesture: CalendarSwipeGesture | null = null
let calendarSwipeSuppressClick = false
let calendarSwipeClickTimer: number | undefined

/** 是否启用减少动态效果：开启时跳过翻页轨道动画，直接切换月份。 */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function measureCalendarViewport(): void {
  const width = calendarViewport.value?.clientWidth ?? 0
  if (width > 0) calendarPageWidth.value = width
}

/** 首尾页继续向外拖动时使用与策划翻页一致的阻尼，跟手但不露出大块空白。 */
function calendarDragOffset(dx: number): number {
  if (dx < 0 && !canNextMonth.value) return dx * 0.28
  if (dx > 0 && calendarPageIndex.value <= 0) return dx * 0.28
  return dx
}

/** 开始横向拖动：临时挂载相邻月份、测量轨道宽度并关闭过渡，让页面 1:1 跟随手指。 */
function expandCalendarPager(): void {
  measureCalendarViewport()
  calendarTrackOffset.value = 0
  calendarPagesExpanded.value = true
  calendarDragging.value = true
  calendarPagerAnimate.value = false
  ensureAdjacentSummaries()
}

/** 松手后让轨道在 320ms 内吸附到目标页；delta=0 表示回弹到当前月、不切换。 */
function finishCalendarTurn(delta: -1 | 0 | 1): void {
  calendarDragging.value = false
  calendarTurnDelta = delta
  calendarPagerAnimate.value = true
  calendarTrackOffset.value = delta === 0 ? 0 : -delta * (Math.max(1, calendarPageWidth.value) + CALENDAR_PAGE_GAP)
  calendarTurning.value = true
  if (prefersReducedMotion()) { completeCalendarTurn(); return }
  if (calendarTurnTimer !== undefined) window.clearTimeout(calendarTurnTimer)
  calendarTurnTimer = window.setTimeout(completeCalendarTurn, CALENDAR_PAGE_TRANSITION_MS)
}

/** 过渡结束：提交月份并收起相邻页；月份与收起在同一渲染批次内完成，轨道不会闪回旧页。 */
function completeCalendarTurn(): void {
  if (calendarTurnTimer !== undefined) { window.clearTimeout(calendarTurnTimer); calendarTurnTimer = undefined }
  const delta = calendarTurnDelta
  calendarTurnDelta = 0
  if (delta !== 0) chooseMonth(delta)
  calendarPagesExpanded.value = false
  calendarDragging.value = false
  calendarPagerAnimate.value = false
  calendarTrackOffset.value = 0
  calendarTurning.value = false
  // 收起后轨道基准位置发生变化（旧页索引 1/2 → 新页索引 0）；等浏览器以“无过渡”状态采样两帧后再恢复过渡，
  // 否则会被当成位移动画，导致切换完成后再滑一次。
  void nextTick(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // 若用户在收起后的两帧内已经开始下一次拖动/翻月，不能在这里重新打开过渡，否则跟手会变成位移动画。
        if (!calendarDragging.value && !calendarTurning.value) calendarPagerAnimate.value = true
      })
    })
  })
}

/** 左右箭头与滑动共用：临时挂载相邻页，从当前月滑向目标月，过渡结束后提交。 */
function turnMonth(delta: number): void {
  if (calendarTurning.value || calendarDragging.value) return
  if (delta > 0 && !canNextMonth.value) return
  if (prefersReducedMotion()) { chooseMonth(delta); return }
  measureCalendarViewport()
  calendarPagesExpanded.value = true
  calendarDragging.value = false
  calendarPagerAnimate.value = false
  calendarTrackOffset.value = 0
  calendarTurnDelta = delta > 0 ? 1 : -1
  calendarTurning.value = true
  ensureAdjacentSummaries()
  void nextTick(() => {
    // 先让展开后的轨道在当前位置（无过渡）完成一帧布局，再滑向目标页。
    void calendarViewport.value?.querySelector<HTMLElement>('.calendar-search-track')?.offsetWidth
    calendarPagerAnimate.value = true
    calendarTrackOffset.value = -calendarTurnDelta * (Math.max(1, calendarPageWidth.value) + CALENDAR_PAGE_GAP)
    if (calendarTurnTimer !== undefined) window.clearTimeout(calendarTurnTimer)
    calendarTurnTimer = window.setTimeout(completeCalendarTurn, CALENDAR_PAGE_TRANSITION_MS)
  })
}

/** 只有落在日期网格、空占位或星期行上的单指触摸才启动翻月；月份标题、箭头与错误重试保持原有点击语义。 */
function beginCalendarSwipe(event: TouchEvent): void {
  calendarSwipeGesture = null
  if (jumpOpen.value || calendarTurning.value || calendarDragging.value || event.touches.length !== 1) return
  const target = event.target
  if (target instanceof Element && target.closest('.calendar-search-heading, .calendar-search-status')) return
  const touch = event.touches[0]
  if (!touch) return
  calendarSwipeGesture = { identifier: touch.identifier, startX: touch.clientX, startY: touch.clientY, axis: null, lastX: touch.clientX, lastTime: performance.now(), velocity: 0 }
}

/** 单指先锁方向：纵向优先交给页面滚动；横向锁定后展开相邻页、阻止浏览器接管并抑制尾随 click。 */
function moveCalendarSwipe(event: TouchEvent): void {
  const gesture = calendarSwipeGesture
  if (!gesture) return
  if (event.touches.length !== 1) {
    calendarSwipeGesture = null
    if (calendarDragging.value) finishCalendarTurn(0)
    return
  }
  const touch = Array.from(event.touches).find(item => item.identifier === gesture.identifier)
  if (!touch) return
  const dx = touch.clientX - gesture.startX
  const dy = touch.clientY - gesture.startY
  if (gesture.axis === null) {
    if (Math.abs(dy) > CALENDAR_SWIPE_MIN_START && Math.abs(dy) >= Math.abs(dx)) { gesture.axis = 'y'; return }
    if (Math.abs(dx) > CALENDAR_SWIPE_MIN_START && Math.abs(dx) > Math.abs(dy) * 1.25) {
      gesture.axis = 'x'
      expandCalendarPager()
    } else return
  }
  if (gesture.axis !== 'x') return
  if (event.cancelable) event.preventDefault()
  const now = performance.now()
  const elapsed = Math.max(1, now - gesture.lastTime)
  gesture.velocity = (touch.clientX - gesture.lastX) / elapsed
  gesture.lastX = touch.clientX
  gesture.lastTime = now
  calendarTrackOffset.value = calendarDragOffset(dx)
  if (Math.abs(dx) > CALENDAR_SWIPE_MIN_START) suppressCalendarClick()
}

/** 松手后按位移阈值或速度吸附翻页：左滑下个月、右滑上个月；首尾由 canNextMonth/页面边界兜底。 */
function endCalendarSwipe(event: TouchEvent): void {
  const gesture = calendarSwipeGesture
  calendarSwipeGesture = null
  if (!gesture || gesture.axis !== 'x' || !calendarPagesExpanded.value) return
  const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.identifier) ?? event.changedTouches[0]
  if (!touch) { finishCalendarTurn(0); return }
  const dx = touch.clientX - gesture.startX
  const dy = touch.clientY - gesture.startY
  const heldStill = performance.now() - gesture.lastTime > 90
  const velocity = heldStill ? 0 : gesture.velocity
  const threshold = Math.max(24, Math.max(1, calendarPageWidth.value) * CALENDAR_SWIPE_THRESHOLD_RATIO)
  let delta: -1 | 0 | 1 = 0
  if (dx <= -threshold || (velocity < -CALENDAR_SWIPE_VELOCITY && dx < -12)) delta = 1
  else if (dx >= threshold || (velocity > CALENDAR_SWIPE_VELOCITY && dx > 12)) delta = -1
  if (delta === 1 && !canNextMonth.value) delta = 0
  suppressCalendarClick()
  finishCalendarTurn(delta)
}

function cancelCalendarSwipe(): void {
  calendarSwipeGesture = null
  if (calendarDragging.value) finishCalendarTurn(0)
}

/** 横滑后的合成 click 约 350ms 内只吞掉一次；避免滑动翻月时误选当天或取消日期筛选。 */
function suppressCalendarClick(): void {
  calendarSwipeSuppressClick = true
  if (calendarSwipeClickTimer !== undefined) window.clearTimeout(calendarSwipeClickTimer)
  calendarSwipeClickTimer = window.setTimeout(() => {
    calendarSwipeClickTimer = undefined
    calendarSwipeSuppressClick = false
  }, 350)
}

/** 捕获阶段拦截横滑后尾随的 click；非抑制窗口内的正常点选仍冒泡到日期格按钮自身。 */
function onCalendarClickCapture(event: MouseEvent): void {
  if (!calendarSwipeSuppressClick) return
  calendarSwipeSuppressClick = false
  if (calendarSwipeClickTimer !== undefined) {
    window.clearTimeout(calendarSwipeClickTimer)
    calendarSwipeClickTimer = undefined
  }
  event.preventDefault()
  event.stopPropagation()
}

/** 以 1900 为起点按 12 年分页，尾页对齐农历数据起点与今天所在年，未来年份不展示。 */
function yearPageFor(year: number): number {
  return 1900 + Math.floor((year - 1900) / 12) * 12
}
const lastYearPage = computed(() => yearPageFor(currentYear.value))

/** 切换跳转视图后焦点移到新视图首个可用按钮，避免被点击按钮卸载后焦点落回 body。 */
function focusJumpView(): void {
  if (!jumpOpen.value || !jumpPanel.value) return
  const target = jumpPanel.value.querySelector<HTMLElement>('.calendar-jump-grid button:not([disabled]), .calendar-jump-day:not([disabled])')
  ;(target ?? jumpPanel.value).focus()
}

/** 打开跳转面板：初始定位在当前查看月份（已限制不晚于今天），默认显示日期网格。 */
function openJump(): void {
  // 翻页过渡期间不打开跳转面板，避免面板定位与正在滑动的轨道互相叠加。
  if (calendarTurning.value || calendarDragging.value) return
  // 后台停留跨日后，打开面板前先刷新“今天”，避免仍按旧日上限生成日期。
  refreshToday()
  const [year, month] = effectiveMonth.value.split('-').map(Number)
  jumpYear.value = Math.min(year || currentYear.value, currentYear.value)
  jumpMonth.value = year === currentYear.value
    ? Math.min(month || 1, currentMonthNumber.value)
    : (month || 1)
  yearPage.value = yearPageFor(jumpYear.value)
  jumpMode.value = 'day'
  jumpOpen.value = true
  void nextTick(() => {
    positionJump()
    jumpPanel.value?.focus()
    window.addEventListener('keydown', onJumpKeydown)
    window.addEventListener('resize', positionJump)
  })
}

function closeJump(restoreFocus = true): void {
  if (!jumpOpen.value) return
  jumpOpen.value = false
  window.removeEventListener('keydown', onJumpKeydown)
  window.removeEventListener('resize', positionJump)
  if (restoreFocus) void nextTick(() => monthTrigger.value?.focus())
}

function onJumpKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeJump()
    return
  }
  // 面板是模态对话框：Tab 在面板按钮之间循环，避免焦点移到被遮罩的背景页面。
  if (event.key === 'Tab' && jumpPanel.value) {
    const focusables = Array.from(jumpPanel.value.querySelectorAll<HTMLElement>('button:not([disabled])'))
    if (!focusables.length) return
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    // 视图切换或重试按钮消失后焦点可能落到 body；下一次 Tab 直接拉回面板，不能逃出模态框。
    if (!jumpPanel.value.contains(active)) {
      event.preventDefault()
      first.focus()
      return
    }
    if (event.shiftKey && (active === first || active === jumpPanel.value)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }
}

function toggleJump(): void {
  if (jumpOpen.value) closeJump()
  else openJump()
}

/** 将面板贴在年月按钮下方并限制在视口内；屏幕不够高时上移，面板内部可滚动。 */
function positionJump(): void {
  if (!monthTrigger.value) return
  const rect = monthTrigger.value.getBoundingClientRect()
  const width = Math.min(360, Math.max(280, window.innerWidth - 24))
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12))
  const height = jumpPanel.value?.offsetHeight ?? 380
  const preferredTop = rect.bottom + 8
  const top = preferredTop + height > window.innerHeight - 12
    ? Math.max(12, window.innerHeight - height - 12)
    : preferredTop
  jumpPosition.value = { top, left, width }
}

function showYearMode(): void {
  yearPage.value = yearPageFor(jumpYear.value)
  jumpMode.value = 'year'
  void nextTick(focusJumpView)
}

function showMonthMode(): void {
  jumpMode.value = 'month'
  void nextTick(focusJumpView)
}

function shiftYearPage(delta: number): void {
  const next = yearPage.value + delta
  if (next < 1900 || next > lastYearPage.value) return
  yearPage.value = next
}

/** 跳转到其它年/月时，原选中日期若不在目标月份则清除日期筛选，避免旧筛选让新月份显示为空。 */
function clearDateOutsideJumpMonth(monthKey: string): void {
  if (selectedDate.value && selectedDate.value.slice(0, 7) !== monthKey) {
    emit('update:filters', { ...props.filters, date_from: undefined, date_to: undefined })
  }
}

/** 选中年份即跳转到该年的当前面板月份，并进入月份选择；关闭面板也可保留这次年份跳转。 */
function chooseJumpYear(year: number): void {
  if (!galleryYearAllowed(year, today.value)) return
  jumpYear.value = year
  // 从往年切回今年时，若原面板月份尚未到来，则收口到当前月，月份视图也不显示未来月份。
  if (year === currentYear.value && jumpMonth.value > currentMonthNumber.value) {
    jumpMonth.value = currentMonthNumber.value
  }
  const targetMonth = `${year}-${String(jumpMonth.value).padStart(2, '0')}`
  emit('update:month', targetMonth)
  clearDateOutsideJumpMonth(targetMonth)
  jumpMode.value = 'month'
  void nextTick(focusJumpView)
}

/** 选中月份即跳转到该月并进入日期选择；关闭面板也可保留这次月份跳转。 */
function chooseJumpMonth(month: number): void {
  if (month < 1 || month > 12) return
  if (jumpYear.value === currentYear.value && month > currentMonthNumber.value) return
  jumpMonth.value = month
  emit('update:month', jumpMonthKey.value)
  clearDateOutsideJumpMonth(jumpMonthKey.value)
  jumpMode.value = 'day'
  void nextTick(focusJumpView)
}

/** 选中某天：同步顶部月份与日期筛选，然后关闭面板。 */
function selectJumpDay(day: string): void {
  if (!galleryDayAllowed(day, today.value)) return
  if (!galleryMonthAllowed(day.slice(0, 7), today.value)) return
  const [year, month] = day.split('-').map(Number)
  jumpYear.value = year
  jumpMonth.value = month
  if (props.month !== jumpMonthKey.value) emit('update:month', jumpMonthKey.value)
  emit('update:filters', { ...props.filters, date_from: day, date_to: day })
  closeJump()
}

function jumpToday(): void {
  today.value = galleryChinaDay()
  selectJumpDay(today.value)
}

/** 跨日/回到前台时立即刷新北京时间今天；日期变化才重新请求，日期未变不增加网络负担。 */
function refreshToday(): void {
  const next = galleryChinaDay()
  if (next === today.value) return
  const monthChanged = next.slice(0, 7) !== today.value.slice(0, 7)
  today.value = next
  if (monthChanged) monthSummaries.value = {}
  void load()
  refreshActivity()
  if (jumpOpen.value) void loadJumpSummary()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') refreshToday()
}

/** 父页面若恢复出未来月份或非法月份，立即回写为不晚于今天的月份，避免标题、网格与数量请求露出未来内容。 */
watch([() => props.month, currentMonth], ([month]) => {
  const target = galleryClampMonth(month, today.value)
  if (month !== target) emit('update:month', target)
}, { immediate: true })
/** 数据刷新后相邻月份预取可能过期：保留当前月（load 正在刷新），其余月份重新预取。 */
watch(() => props.revision, () => {
  const current = effectiveMonth.value
  const kept = monthSummaries.value[current]
  monthSummaries.value = kept ? { [current]: kept } : {}
})
watch([() => props.month, () => props.revision], ([, revision], [, previousRevision]) => {
  void load()
  if (revision !== previousRevision && revision !== undefined) refreshActivity()
}, { immediate: true })
/** 面板打开、切月或页面数据刷新时同步该月图片数量；关闭后取消旧请求并清空数据，避免再次打开闪现旧月份数量。 */
watch([jumpOpen, jumpMonthKey, () => props.revision], ([open]) => {
  if (open) {
    void loadJumpSummary()
    return
  }
  jumpRequestVersion += 1
  jumpSummary.value = {}
  jumpSummaryMonth.value = ''
  jumpCountsLoading.value = false
  jumpCountsError.value = ''
}, { immediate: true })
/**
 * 目标胶囊跟随的日期可能来自其他月份或年份：只要它与当前查看月份不同，
 * 同步准备该月的图片回退与年度活动，选中历史日期后不会长期停在 0 或旧目标。
 */
watch([focusDay, effectiveMonth], ([day, month]) => {
  void loadActivity(Number(day.slice(0, 4)))
  const focusMonthKey = day.slice(0, 7)
  if (focusMonthKey !== month && !monthSummaries.value[focusMonthKey]) void loadMonthSummary(focusMonthKey)
}, { immediate: true })
watch(() => [auth.orgid, auth.user?.business_id, auth.sessionVersion], () => {
  today.value = galleryChinaDay()
  monthSummaries.value = {}
  monthSummaryVersions.clear()
  // 空间切换后旧活动响应必须失效；目标弹窗与保存状态一并关闭，避免把旧空间目标带入新空间。
  activityEpoch += 1
  activityByYear.value = {}
  activityVersions.clear()
  activityInflight.clear()
  goalOpen.value = false
  goalSaving.value = false
  goalError.value = ''
  void load()
  if (jumpOpen.value) void loadJumpSummary()
})
/** 跨日或后台新增图片后自动刷新“今天”与每日数量；页面不可见时跳过请求。 */
timer = window.setInterval(() => {
  if (document.visibilityState !== 'visible') return
  today.value = galleryChinaDay()
  void load()
  refreshActivity()
  if (jumpOpen.value) void loadJumpSummary()
}, 30_000)
window.addEventListener('focus', refreshToday)
document.addEventListener('visibilitychange', onVisibilityChange)
onMounted(() => {
  measureCalendarViewport()
  if (calendarViewport.value && typeof ResizeObserver !== 'undefined') {
    calendarViewportObserver = new ResizeObserver(() => { measureCalendarViewport() })
    calendarViewportObserver.observe(calendarViewport.value)
  }
})
onBeforeUnmount(() => {
  requestVersion += 1
  jumpRequestVersion += 1
  activityEpoch += 1
  if (timer !== undefined) window.clearInterval(timer)
  if (calendarSwipeClickTimer !== undefined) window.clearTimeout(calendarSwipeClickTimer)
  if (calendarTurnTimer !== undefined) window.clearTimeout(calendarTurnTimer)
  calendarViewportObserver?.disconnect()
  calendarViewportObserver = null
  window.removeEventListener('focus', refreshToday)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('keydown', onJumpKeydown)
  window.removeEventListener('resize', positionJump)
})
</script>

<template>
  <section
    class="calendar-search"
    :class="{ 'is-loading': loading, 'is-compact': calendarWeeks >= 6 }"
    :aria-label="t('gallery.library.calendarSearch')"
    :aria-busy="loading"
    :style="{ '--calendar-weeks': calendarWeeks }"
    data-content-zoom-ignore
    @click.capture="onCalendarClickCapture"
    @touchstart="beginCalendarSwipe"
    @touchmove="moveCalendarSwipe"
    @touchend="endCalendarSwipe"
    @touchcancel="cancelCalendarSwipe"
  >
    <header class="calendar-search-heading">
      <div class="calendar-search-month">
        <button type="button" class="calendar-search-nav" :aria-label="t('gallery.library.previousMonth')" :title="t('gallery.library.previousMonth')" @click="turnMonth(-1)">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
        </button>
        <h2>
          <button
            ref="monthTrigger"
            type="button"
            class="calendar-search-month-trigger"
            :aria-label="t('gallery.library.jumpCurrent', { month: monthLabel })"
            :title="t('gallery.library.jumpTitle')"
            aria-haspopup="dialog"
            :aria-expanded="jumpOpen"
            @click="openJump"
          >
            <span>{{ monthLabel }}</span>
            <el-icon aria-hidden="true"><ArrowDown /></el-icon>
          </button>
        </h2>
        <button type="button" class="calendar-search-nav" :disabled="!canNextMonth" :aria-label="t('gallery.library.nextMonth')" :title="t('gallery.library.nextMonth')" @click="turnMonth(1)">
          <el-icon aria-hidden="true"><ArrowRight /></el-icon>
        </button>
      </div>
      <!-- 目标胶囊跟随选中日期（未选时今天）；作用范围直接显示在胶囊上，避免头部与日期格各显示一套口径。 -->
      <button
        type="button"
        class="calendar-goal-trigger"
        :class="{ 'has-target': focusGoal.target > 0 }"
        :aria-label="goalTriggerLabel"
        :title="goalTriggerLabel"
        @click="openGoal"
      >
        <span class="calendar-goal-ring" :class="{ 'is-off': !focusGoal.target }" :style="goalFocusStyle" aria-hidden="true">
          <el-icon><Aim /></el-icon>
        </span>
        <span class="calendar-goal-value" aria-hidden="true">{{ focusGoal.target ? `${goalNumber(focusGoal.saved)}/${goalNumber(focusGoal.target)}` : t('gallery.library.goalChip') }}</span>
        <span class="calendar-goal-caption" aria-hidden="true">{{ goalScopeLabel }}</span>
      </button>
    </header>

    <div class="calendar-search-week" aria-hidden="true"><span v-for="day in weekdays" :key="day">{{ day }}</span></div>

    <!--
      r48：与策划脚本翻页一致的横向轨道。静止时只渲染当前月；开始拖动或箭头翻月时临时挂载相邻月，
      轨道 1:1 跟手并在 320ms 内吸附，过渡结束后提交月份并收起相邻页。
    -->
    <div ref="calendarViewport" class="calendar-search-viewport">
      <div
        class="calendar-search-track"
        :class="{ 'is-dragging': calendarDragging, 'is-instant': !calendarPagerAnimate }"
        :style="calendarTrackStyle"
      >
        <section
          v-for="page in calendarPages"
          :key="page.key"
          class="calendar-search-page"
          :class="{ 'is-compact': page.compact, 'is-current': page.key === effectiveMonth }"
          :data-month="page.key"
          :aria-hidden="page.key !== effectiveMonth ? 'true' : undefined"
          :inert="page.key !== effectiveMonth"
        >
          <div class="calendar-search-days" :style="{ '--calendar-weeks': page.weeks }">
            <template v-for="(day, index) in page.visibleCalendar" :key="day || `empty-${index}`">
              <button
                v-if="day"
                type="button"
                class="calendar-search-day"
                :class="{ today: day === today, selected: selectedDate === day, 'has-goal': dayTarget(day, page.key) > 0, 'is-goal-met': dayGoalMet(day, page.key), 'has-goal-progress': dayGoalInProgress(day, page.key) }"
                :style="dayGoalStyle(day, page.key)"
                :aria-label="dayLabel(day, page.key)"
                :aria-pressed="selectedDate === day"
                :aria-current="day === today ? 'date' : undefined"
                :title="dayLabel(day, page.key)"
                @click="selectDay(day)"
              >
                <span class="calendar-search-day-content">
                  <span class="calendar-search-day-head"><strong>{{ Number(day.slice(-2)) }}</strong></span>
                  <span v-if="daySubLabel(day)" class="calendar-search-lunar" :class="{ 'is-festival': isFestivalDay(day) }">{{ daySubLabel(day) }}</span>
                </span>
                <!-- 左侧上方公历日、下方农历/节日；图片数量胶囊固定在右侧同一水平带，窄屏也不挤占农历行。 -->
                <small v-if="dayStoredCount(day, page.key)" class="calendar-search-day-count" :class="{ 'is-wide': dayStoredCount(day, page.key) >= 1000 }">{{ badgeNumber(dayStoredCount(day, page.key)) }}</small>
              </button>
              <span v-else class="calendar-search-empty" aria-hidden="true" />
            </template>
          </div>
        </section>
      </div>
    </div>

    <div v-if="error" class="calendar-search-status" role="alert">
      <span>{{ error }}</span>
      <button type="button" @click="load">{{ t('gallery.library.retry') }}</button>
    </div>
  </section>

  <Teleport to="body">
    <div v-if="jumpOpen" class="calendar-jump-layer" @click.self="closeJump()" @touchmove.self.prevent @wheel.self.prevent>
      <section
        ref="jumpPanel"
        class="calendar-jump-panel"
        role="dialog"
        aria-modal="true"
        :aria-label="t('gallery.library.jumpTitle')"
        tabindex="-1"
        :style="{ top: `${jumpPosition.top}px`, left: `${jumpPosition.left}px`, width: `${jumpPosition.width}px` }"
      >
        <header class="calendar-jump-header">
          <div class="calendar-jump-heading">
            <template v-if="jumpMode === 'day'">
              <button type="button" class="calendar-jump-title-button" @click="showYearMode">
                <span>{{ t('gallery.library.yearButton', { year: jumpYear }) }}</span>
                <el-icon aria-hidden="true"><ArrowDown /></el-icon>
              </button>
              <button type="button" class="calendar-jump-title-button" @click="showMonthMode">
                <span>{{ galleryMonthName(jumpMonth, locale, 'long') }}</span>
                <el-icon aria-hidden="true"><ArrowDown /></el-icon>
              </button>
            </template>
            <template v-else-if="jumpMode === 'month'">
              <button type="button" class="calendar-jump-title-button" @click="showYearMode">
                <span>{{ t('gallery.library.yearButton', { year: jumpYear }) }}</span>
                <el-icon aria-hidden="true"><ArrowDown /></el-icon>
              </button>
              <span class="calendar-jump-caption">{{ t('gallery.library.chooseMonth') }}</span>
            </template>
            <template v-else>
              <button type="button" class="calendar-jump-nav" :disabled="!canPreviousYears" :aria-label="t('gallery.library.previousYears')" @click="shiftYearPage(-12)">
                <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
              </button>
              <span class="calendar-jump-caption">{{ t('gallery.library.yearRange', { from: jumpYearRange.from, to: jumpYearRange.to }) }}</span>
              <button type="button" class="calendar-jump-nav" :disabled="!canNextYears" :aria-label="t('gallery.library.nextYears')" @click="shiftYearPage(12)">
                <el-icon aria-hidden="true"><ArrowRight /></el-icon>
              </button>
            </template>
          </div>
          <button type="button" class="calendar-jump-close" :aria-label="t('gallery.library.close')" :title="t('gallery.library.close')" @click="closeJump()">
            <el-icon aria-hidden="true"><Close /></el-icon>
          </button>
        </header>

        <div v-if="jumpMode === 'day'" class="calendar-jump-day-view">
          <div class="calendar-jump-week" aria-hidden="true"><span v-for="weekday in weekdays" :key="weekday">{{ weekday }}</span></div>
          <div class="calendar-jump-days" role="group" :aria-label="t('gallery.library.chooseDay')" :aria-busy="jumpCountsLoading">
            <template v-for="(day, index) in jumpVisibleCalendar" :key="day || `jump-empty-${index}`">
              <button
                v-if="day"
                type="button"
                class="calendar-jump-day"
                :class="{ today: day === today, selected: selectedDate === day }"
                :aria-label="panelDayLabel(day)"
                :aria-pressed="selectedDate === day"
                :aria-current="day === today ? 'date' : undefined"
                :title="panelDayLabel(day)"
                @click="selectJumpDay(day)"
              >
                <span class="calendar-jump-day-content">
                  <strong>{{ Number(day.slice(-2)) }}</strong>
                  <small v-if="daySubLabel(day)" class="calendar-jump-lunar" :class="{ 'is-festival': isFestivalDay(day) }">{{ daySubLabel(day) }}</small>
                </span>
                <!-- 面板与主日历同款：左侧日期与农历/节日，右侧该月图片数量。 -->
                <small v-if="jumpDayCount(day)" class="calendar-jump-day-count" :class="{ 'is-wide': jumpDayCount(day) >= 1000 }">{{ badgeNumber(jumpDayCount(day)) }}</small>
              </button>
              <span v-else class="calendar-jump-empty" aria-hidden="true" />
            </template>
          </div>
          <div v-if="jumpCountsError" class="calendar-jump-status" role="alert">
            <span>{{ jumpCountsError }}</span>
            <button type="button" @click="retryJumpSummary">{{ t('gallery.library.retry') }}</button>
          </div>
        </div>

        <div v-else-if="jumpMode === 'month'" class="calendar-jump-grid is-months" role="group" :aria-label="t('gallery.library.chooseMonth')">
          <button
            v-for="month in jumpMonths"
            :key="month"
            type="button"
            class="calendar-jump-cell"
            :class="{ active: month === jumpMonth }"
            :aria-pressed="month === jumpMonth"
            @click="chooseJumpMonth(month)"
          >{{ galleryMonthName(month, locale, 'short') }}</button>
        </div>

        <div v-else class="calendar-jump-grid is-years" role="group" :aria-label="t('gallery.library.chooseYear')">
          <button
            v-for="year in jumpYears"
            :key="year"
            type="button"
            class="calendar-jump-cell"
            :class="{ active: year === jumpYear }"
            :aria-pressed="year === jumpYear"
            @click="chooseJumpYear(year)"
          >{{ t('gallery.library.yearButton', { year }) }}</button>
        </div>

        <footer class="calendar-jump-footer">
          <button type="button" class="calendar-jump-today" @click="jumpToday">{{ t('gallery.library.today') }}</button>
        </footer>
      </section>
    </div>
  </Teleport>

  <!-- 目标设置只在需要时打开，复用现有每日目标接口；日历主体不因设置表单增加常驻高度。 -->
  <el-dialog
    v-model="goalOpen"
    :title="t('gallery.library.goalTitle')"
    width="min(440px, calc(100vw - 32px))"
    :close-on-click-modal="false"
    append-to-body
    class="calendar-goal-dialog"
  >
    <el-form label-position="top" @submit.prevent="saveGoal">
      <el-form-item :label="t('gallery.library.goalEnabled')">
        <el-switch v-model="goalDraft.enabled" />
      </el-form-item>
      <el-form-item :label="t('gallery.library.target')">
        <el-input-number v-model="goalDraft.target" :min="1" :max="100000" :precision="0" :disabled="!goalDraft.enabled" />
      </el-form-item>
      <el-form-item :label="t('gallery.library.reminderTime')">
        <el-time-select v-model="goalDraft.reminder_time" start="00:00" end="23:55" step="00:05" :clearable="false" :disabled="!goalDraft.enabled" />
      </el-form-item>
      <p class="calendar-goal-hint">{{ t('gallery.library.goalHint') }}</p>
      <p v-if="goalError" class="calendar-goal-error" role="alert">{{ goalError }}</p>
    </el-form>
    <template #footer>
      <el-button :disabled="goalSaving" @click="goalOpen = false">{{ t('gallery.library.cancel') }}</el-button>
      <el-button type="primary" :loading="goalSaving" @click="saveGoal">{{ t('gallery.library.save') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.calendar-search {
  --calendar-gap: 2px;
  --calendar-heading: 24px;
  --calendar-week: 14px;
  --calendar-row: 28px;
  --calendar-pad-y: 6px;
  --calendar-pad-x: 8px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  height: calc(var(--calendar-heading) + var(--calendar-week) + var(--calendar-row) * var(--calendar-weeks, 6) + var(--calendar-pad-y) * 2 + 4px);
  min-height: 0;
  margin: 0 0 4px;
  padding: var(--calendar-pad-y) var(--calendar-pad-x);
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--surface-overlay) 78%, transparent);
  box-shadow: var(--soft-shadow);
  /* r47：横向滑动由日历自己翻月，纵向仍交给页面滚动；避免浏览器把横滑当作页面横移或返回手势。 */
  touch-action: pan-y;
}
.calendar-search-heading { display: flex; flex: 0 0 var(--calendar-heading); align-items: center; justify-content: center; position: relative; gap: 8px; min-width: 0; }
.calendar-search-month { display: flex; align-items: center; gap: 2px; min-width: 0; }
.calendar-search-month h2 { display: flex; min-width: 0; margin: 0; color: var(--ink); font-size: 12.5px; font-weight: 600; line-height: 1.1; }
/* 年月标题兼作跳转入口：保留 h2 语义，按钮内展示月份与向下箭头；点击后打开年/月/日面板。 */
.calendar-search-month-trigger { display: inline-flex; min-width: 0; max-width: 100%; min-height: 24px; align-items: center; gap: 1px; padding: 0 2px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.calendar-search-month-trigger > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-month-trigger > .el-icon { flex: 0 0 auto; color: var(--muted); font-size: 10px; }
.calendar-search-month-trigger:hover { background: var(--surface-soft); color: var(--ink); }
.calendar-search-month-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* 目标胶囊贴在标题右侧；月份导航仍居中，作用日期“今天/21日”在手机与桌面都直接显示。 */
.calendar-goal-trigger { position: absolute; top: 50%; right: 0; display: inline-flex; height: 24px; min-width: 0; max-width: 96px; align-items: center; gap: 4px; padding: 0 6px 0 4px; border: 1px solid color-mix(in srgb, var(--accent) 18%, var(--line)); border-radius: 999px; background: color-mix(in srgb, var(--surface-overlay) 86%, transparent); color: var(--ink-soft); font: inherit; font-size: 10px; font-variant-numeric: tabular-nums; line-height: 1; cursor: pointer; transform: translateY(-50%); transition: background-color .16s ease, border-color .16s ease, color .16s ease; }
.calendar-goal-trigger:hover { border-color: color-mix(in srgb, var(--accent) 36%, var(--line)); background: var(--surface); color: var(--ink); }
.calendar-goal-trigger.has-target { color: var(--ink); }
.calendar-goal-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.calendar-goal-ring { position: relative; display: grid; width: 16px; height: 16px; flex: 0 0 auto; place-items: center; }
.calendar-goal-ring::before { position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(var(--accent) var(--goal-focus-progress, 0%), color-mix(in srgb, var(--accent) 14%, transparent) 0); content: ''; -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px)); mask: radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px)); }
.calendar-goal-ring.is-off::before { background: color-mix(in srgb, var(--line) 82%, transparent); }
.calendar-goal-ring > .el-icon { position: relative; z-index: 1; color: var(--accent); font-size: 8px; }
.calendar-goal-ring.is-off > .el-icon { color: var(--muted); }
.calendar-goal-value { max-width: 70px; flex: 0 0 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calendar-goal-caption { min-width: 0; overflow: hidden; color: var(--muted); font-size: 9.5px; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-nav { display: grid; width: 24px; height: 24px; flex: 0 0 auto; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-soft); cursor: pointer; }
.calendar-search-nav:hover:not(:disabled) { background: var(--surface-soft); color: var(--ink); }
.calendar-search-nav:disabled { cursor: default; opacity: .35; }
.calendar-search-nav .el-icon { font-size: 13px; }
.calendar-search-week { display: grid; flex: 0 0 var(--calendar-week); grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--calendar-gap); align-items: center; color: var(--muted); font-size: 9px; line-height: 1; text-align: center; }
/* r48：与策划脚本翻页一致的横向轨道：视口裁切、页面 100% 宽、轨道 translate3d 跟手与 320ms 吸附。 */
.calendar-search-viewport { position: relative; flex: 1 1 0; min-height: 0; overflow: hidden; }
.calendar-search-track { display: flex; gap: 12px; height: 100%; will-change: transform; transition: transform .3s cubic-bezier(.22, .61, .36, 1); }
.calendar-search-track.is-dragging,
.calendar-search-track.is-instant { transition: none; }
.calendar-search-page { display: flex; flex: 0 0 100%; min-width: 0; min-height: 0; height: 100%; flex-direction: column; }
.calendar-search-days { display: grid; flex: 1 1 0; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-template-rows: repeat(var(--calendar-weeks, 6), minmax(0, 1fr)); gap: var(--calendar-gap); min-width: 0; min-height: 0; }
/* 左列上下两行日期与农历/节日、整体在列内居中，右列图片数量垂直居中；更靠近的数量与放大后的字号让日期格更饱满。 */
.calendar-search-day { display: grid; min-width: 0; height: 100%; min-height: 0; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: minmax(0, 1fr); column-gap: 2px; align-items: center; padding: 1px 4px; overflow: hidden; border: 1px solid var(--line); border-radius: 7px; background: var(--surface); color: var(--ink-soft); cursor: pointer; text-align: left; position: relative; }
.calendar-search-day:hover { border-color: color-mix(in srgb, var(--accent) 34%, var(--line)); background: var(--surface-soft); }
.calendar-search-day.today { border-color: var(--accent); }
.calendar-search-day.selected { border-color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }
.calendar-search-day-content { display: flex; min-width: 0; grid-column: 1; grid-row: 1; flex-direction: column; align-items: center; justify-content: center; gap: 0; }
.calendar-search-day-head { display: flex; min-width: 0; align-items: center; }
.calendar-search-day-head strong { color: var(--ink); font-size: 10.5px; font-weight: 550; line-height: 1; }
.calendar-search-day-count { display: inline-flex; grid-column: 2; grid-row: 1; align-self: center; justify-self: end; align-items: center; justify-content: center; padding: 0 2px; border-radius: 6px; background: var(--accent-soft); color: var(--accent); font-size: 8px; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
/* 千位以上放宽徽标字号/内边距，避免 4 位数挤掉同格农历；正常 1～3 位数量使用放大后的字号。 */
.calendar-search-day-count.is-wide { padding: 0 1px; font-size: 6.5px; line-height: 1; }
.calendar-search-day.selected .calendar-search-day-count { background: color-mix(in srgb, var(--surface) 72%, transparent); }
/* 目标进度只在“已有存图且尚未达标”的日期显示，放在数量徽标下方；空进度和已达标不再画通栏底线。 */
.calendar-search-day.has-goal-progress::after { position: absolute; right: 4px; bottom: 2px; z-index: 0; width: 18px; height: 2px; border-radius: 999px; background: linear-gradient(90deg, var(--accent) 0 var(--goal-progress, 0%), transparent var(--goal-progress, 0%) 100%); content: ''; pointer-events: none; }
.calendar-search-day-content, .calendar-search-day-count { position: relative; z-index: 1; }
.calendar-search-day.is-goal-met:not(.selected) .calendar-search-day-count { background: var(--accent); color: var(--accent-ink); }
/* 日期下方农历日/传统节日：节日加粗并使用正文色，普通农历日使用次要色；居中后超宽时仍需省略而不挤占数量。 */
.calendar-search-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 7px; font-variant-numeric: tabular-nums; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-lunar.is-festival { color: var(--ink); font-weight: 600; }
.calendar-search-day.selected .calendar-search-lunar { color: var(--ink-soft); }
.calendar-search-day.selected .calendar-search-lunar.is-festival { color: var(--ink); }
.calendar-search-empty { height: 100%; min-height: 0; border-radius: 8px; }
.calendar-search.is-loading .calendar-search-days,
.calendar-search.is-loading .calendar-search-week { opacity: .55; }
.calendar-search-status { position: absolute; inset: calc(var(--calendar-pad-y) + var(--calendar-heading) + var(--calendar-week) + 2px) var(--calendar-pad-x) var(--calendar-pad-y); display: grid; place-items: center; align-content: center; gap: 8px; padding: 12px; border-radius: 10px; background: color-mix(in srgb, var(--surface) 94%, transparent); color: var(--muted); font-size: 12px; text-align: center; }
.calendar-search-status button { min-height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); color: var(--accent); font: inherit; font-size: 12px; cursor: pointer; }
.calendar-goal-hint { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.7; }
.calendar-goal-error { margin: 8px 0 0; color: var(--danger); font-size: 12px; }
.calendar-search-day:focus-visible,
.calendar-search-nav:focus-visible,
.calendar-search-status button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* r47：移动端日历卡片左右各留 6px 外边距（加页面 6px 侧距与 10px 内边距，视觉留白更宽）；
 * 6 周月份只收紧字号与上下内边距，不取消留白；≤360 另有更窄边距档，保证小屏与 4 位徽标不溢出。 */
@media (max-width: 700px) {
  .calendar-search { width: calc(100% - 22px); margin: 0 11px 4px; }
  .calendar-search-page.is-compact .calendar-search-day { padding: 0 4px; }
  .calendar-search-page.is-compact .calendar-search-day-head strong { font-size: 10px; line-height: 1; }
  .calendar-search-page.is-compact .calendar-search-lunar { font-size: 6.5px; line-height: 1; }
  .calendar-search-page.is-compact .calendar-search-day-count { font-size: 7.5px; line-height: 1; padding: 0 2px; }
}
@media (min-width: 701px) {
  .calendar-search { --calendar-gap: 4px; --calendar-heading: 28px; --calendar-week: 16px; --calendar-row: 34px; --calendar-pad-y: 8px; --calendar-pad-x: 12px; gap: 2px; }
  .calendar-search-month h2 { font-size: 14px; }
  .calendar-search-month-trigger { min-height: 28px; }
  .calendar-goal-trigger { height: 28px; max-width: 154px; gap: 6px; padding: 0 10px 0 6px; font-size: 11.5px; }
  .calendar-goal-ring { width: 20px; height: 20px; }
  .calendar-goal-ring > .el-icon { font-size: 10px; }
  .calendar-goal-caption { display: inline; font-size: 10px; }
  .calendar-search-nav { width: 28px; height: 28px; }
  .calendar-search-nav .el-icon { font-size: 17px; }
  .calendar-search-week { font-size: 10px; }
  /* 桌面日期格较宽：日期/农历与数量作为一个整体居中，徽标紧跟文字，避免两侧相距过远。 */
  .calendar-search-day { grid-template-columns: auto auto; justify-content: center; padding: 2px 5px; border-radius: 9px; }
  .calendar-search-day-content { gap: 0; }
  .calendar-search-day-head strong { font-size: 12px; }
  .calendar-search-day-count { padding: 0 3px; margin-left: 4px; font-size: 9.5px; line-height: 1.1; }
  .calendar-search-day-count.is-wide { font-size: 8px; line-height: 1.05; }
  .calendar-search-lunar { font-size: 8.5px; line-height: 1.05; }
  /* 桌面 6 周月份行高约 34px：收紧日期、农历与存图数量的字号和内边距，左列两行、右列数量仍不溢出。 */
  .calendar-search-page.is-compact .calendar-search-day { padding: 1px 5px; }
  .calendar-search-page.is-compact .calendar-search-day-head strong { font-size: 11px; line-height: 1.05; }
  .calendar-search-page.is-compact .calendar-search-lunar { font-size: 8px; line-height: 1.05; }
  .calendar-search-page.is-compact .calendar-search-day-count { font-size: 9px; line-height: 1.05; }
  .calendar-search-page.is-compact .calendar-search-day-count.is-wide { font-size: 7.5px; }
}
/* ≤360 小屏：隐藏进度数字但保留目标环和“今天/21日”作用范围，目标胶囊仍不挤压月份导航。 */
@media (max-width: 360px) {
  .calendar-goal-trigger { max-width: 72px; justify-content: center; padding: 0 5px 0 4px; }
  .calendar-goal-value { display: none; }
}
/* 年月日跳转面板：Teleport 到 body，仍继承组件 scoped 样式与全站主题令牌。 */
.calendar-jump-layer { position: fixed; inset: 0; z-index: 70; background: rgb(0 0 0 / 22%); -webkit-tap-highlight-color: transparent; }
.calendar-jump-panel { position: fixed; display: flex; flex-direction: column; gap: 10px; max-height: calc(100dvh - 24px); padding: 12px; overflow-y: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--surface-overlay); color: var(--ink); box-shadow: var(--shadow); outline: none; overscroll-behavior: contain; }
.calendar-jump-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.calendar-jump-heading { display: flex; min-width: 0; align-items: center; gap: 2px; }
.calendar-jump-title-button { display: inline-flex; min-height: 32px; align-items: center; gap: 2px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; color: var(--accent); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.calendar-jump-title-button > .el-icon { flex: 0 0 auto; font-size: 12px; opacity: .78; }
.calendar-jump-title-button:hover { background: var(--accent-soft); }
.calendar-jump-caption { padding: 0 6px; color: var(--muted); font-size: 12px; white-space: nowrap; }
.calendar-jump-nav, .calendar-jump-close { display: grid; width: 32px; height: 32px; flex: 0 0 auto; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-soft); cursor: pointer; }
.calendar-jump-nav:hover:not(:disabled), .calendar-jump-close:hover { background: var(--surface-soft); color: var(--ink); }
.calendar-jump-nav:disabled { cursor: default; opacity: .35; }
.calendar-jump-nav .el-icon, .calendar-jump-close .el-icon { font-size: 16px; }
.calendar-jump-close { color: var(--muted); }
.calendar-jump-day-view { display: flex; flex-direction: column; gap: 4px; }
.calendar-jump-week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; color: var(--muted); font-size: 10px; line-height: 1.2; text-align: center; }
.calendar-jump-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-auto-rows: 42px; gap: 2px; }
/* r47：面板日期格与主日历同款放大字号、日期/农历列内居中，数量更靠近日期，仍保持右列同一水平带。 */
.calendar-jump-day { display: grid; min-width: 0; height: 42px; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: minmax(0, 1fr); column-gap: 2px; align-items: center; padding: 2px 2px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink-soft); cursor: pointer; text-align: left; }
.calendar-jump-day-content { display: flex; min-width: 0; grid-column: 1; grid-row: 1; flex-direction: column; align-items: center; justify-content: center; gap: 1px; }
.calendar-jump-day strong { color: var(--ink); font-size: 14px; font-weight: 600; line-height: 1.1; }
.calendar-jump-day:hover { background: var(--surface-soft); }
.calendar-jump-day.today { border-color: var(--accent); }
.calendar-jump-day.selected { border-color: var(--accent); background: var(--accent); color: var(--accent-ink); }
.calendar-jump-day.selected strong { color: var(--accent-ink); }
.calendar-jump-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 9.5px; line-height: 1.1; text-overflow: ellipsis; white-space: nowrap; }
.calendar-jump-lunar.is-festival { color: var(--ink); font-weight: 600; }
.calendar-jump-day.selected .calendar-jump-lunar { color: color-mix(in srgb, var(--accent-ink) 86%, transparent); }
.calendar-jump-day.selected .calendar-jump-lunar.is-festival { color: var(--accent-ink); }
.calendar-jump-day-count { display: inline-flex; grid-column: 2; grid-row: 1; align-self: center; justify-self: end; align-items: center; justify-content: center; padding: 0 3px; border-radius: 6px; background: var(--accent-soft); color: var(--accent); font-size: 10px; font-variant-numeric: tabular-nums; line-height: 1.2; white-space: nowrap; }
.calendar-jump-day-count.is-wide { padding: 0 1px; font-size: 8px; }
.calendar-jump-day.selected .calendar-jump-day-count { background: color-mix(in srgb, var(--accent-ink) 22%, transparent); color: var(--accent-ink); }
.calendar-jump-empty { height: 42px; }
.calendar-jump-status { display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--muted); font-size: 12px; }
.calendar-jump-status button { min-height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); color: var(--accent); font: inherit; font-size: 12px; cursor: pointer; }
.calendar-jump-grid { display: grid; gap: 6px; }
.calendar-jump-grid.is-months { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.calendar-jump-grid.is-years { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.calendar-jump-cell { min-height: 42px; padding: 0 6px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--ink-soft); font: inherit; font-size: 13px; cursor: pointer; }
.calendar-jump-cell:hover { border-color: color-mix(in srgb, var(--accent) 32%, var(--line)); background: var(--surface-soft); }
.calendar-jump-cell.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.calendar-jump-footer { display: flex; justify-content: flex-end; }
.calendar-jump-today { min-height: 32px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: var(--accent); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.calendar-jump-today:hover { background: var(--accent-soft); }
.calendar-jump-title-button:focus-visible,
.calendar-jump-nav:focus-visible,
.calendar-jump-close:focus-visible,
.calendar-jump-day:focus-visible,
.calendar-jump-cell:focus-visible,
.calendar-jump-today:focus-visible,
.calendar-jump-status button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* 320～380 窄屏面板：收紧日期格内边距与数量字号，保证 3～4 位数徽标仍位于右列且农历不被截断。 */
@media (max-width: 380px) {
  .calendar-jump-panel { padding: 10px 8px; }
  .calendar-jump-day { column-gap: 1px; padding: 2px 1px; }
  .calendar-jump-day strong { font-size: 13px; }
  .calendar-jump-lunar { font-size: 8px; }
  .calendar-jump-day-count { padding: 0 1px; border-radius: 4px; font-size: 9px; line-height: 1.15; }
  .calendar-jump-day-count.is-wide { font-size: 6.5px; }
}
@media (prefers-reduced-motion: reduce) {
  .calendar-search-day, .calendar-search-nav, .calendar-search-track, .calendar-goal-trigger { transition: none; }
}
</style>
