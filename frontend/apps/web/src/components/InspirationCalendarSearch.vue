<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowDown, ArrowLeft, ArrowRight, Close } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { InspirationFacet, InspirationLibraryFilters } from '../api/types'
import { useAuthStore } from '../stores/auth'
import { useCompactViewport } from '../useCompactViewport'
import InspirationThumbnail from './InspirationThumbnail.vue'
import {
  galleryCalendarDays,
  galleryCalendarWeekCount,
  galleryChinaDay,
  galleryMonthLabel,
  galleryMonthName,
  galleryMonthRange,
  gallerySelectedDay,
  galleryWeekdayLabels,
  shiftGalleryMonth,
} from '../galleryCalendar'
import { galleryDaySubLabel, galleryLunarDayLabel } from '../galleryLunar'

/**
 * 灵感库顶部常驻日历检索：整体固定高度，按当月实际周数（4～6 行）铺满，不保留整行空白；
 * 月份切换、今天/选中态与每日图片数量保留。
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
const compact = useCompactViewport(700)
const today = ref(galleryChinaDay())
const summary = ref<Record<string, InspirationFacet[]>>({})
const loading = ref(false)
const error = ref('')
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
let timer: number | undefined

const monthRange = computed(() => galleryMonthRange(props.month))
const calendar = computed(() => galleryCalendarDays(props.month))
/** 当月实际周数；日期网格只渲染这些周，并让各行等分固定高度，5 周月份不再留出第 6 行空白。 */
const calendarWeeks = computed(() => galleryCalendarWeekCount(props.month))
const visibleCalendar = computed(() => calendar.value.slice(0, calendarWeeks.value * 7))
const weekdays = computed(() => galleryWeekdayLabels(locale.value))
const monthLabel = computed(() => galleryMonthLabel(props.month, locale.value))
const dayFacets = computed(() => new Map((summary.value.days || []).map(day => [day.key, day])))
const selectedDate = computed(() => gallerySelectedDay(props.filters))
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const jumpMonthKey = computed(() => `${jumpYear.value}-${String(jumpMonth.value).padStart(2, '0')}`)
/** 跳转面板的日期网格：只显示当月实际周数，5 周月份不在面板底部留整行空白。 */
const jumpCalendar = computed(() => galleryCalendarDays(jumpMonthKey.value))
const jumpWeeks = computed(() => galleryCalendarWeekCount(jumpMonthKey.value))
const jumpVisibleCalendar = computed(() => jumpCalendar.value.slice(0, jumpWeeks.value * 7))
const jumpYears = computed(() => Array.from({ length: 12 }, (_, index) => yearPage.value + index).filter(year => year >= 1900 && year <= 2100))
const jumpYearRange = computed(() => ({ from: yearPage.value, to: Math.min(yearPage.value + 11, 2100) }))
const canPreviousYears = computed(() => yearPage.value > 1900)
const canNextYears = computed(() => yearPage.value + 12 <= 2100)

function dayCount(day: string): number {
  return dayFacets.value.get(day)?.count || 0
}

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

function dayLabel(day: string): string {
  const sub = daySubTitle(day)
  return `${day}${sub ? ` ${sub}` : ''} ${t('gallery.library.images', { count: number(dayCount(day)) })}`
}

/** 跳转面板日期格不使用主日历的图片数量（可能尚属其它月份），只读日期、农历与节日。 */
function panelDayLabel(day: string): string {
  const sub = daySubTitle(day)
  return `${day}${sub ? ` ${sub}` : ''}`
}

/** 只刷新当前月份每天的图片数量与预览；代次淘汰迟到响应，避免快速翻月串数据。 */
async function load(): Promise<void> {
  const version = ++requestVersion
  loading.value = true
  error.value = ''
  try {
    const result = await api.inspirationBrowseSummary(monthRange.value.from, monthRange.value.to)
    if (version !== requestVersion) return
    summary.value = result
  } catch {
    if (version === requestVersion) error.value = t('gallery.library.loadError')
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

function chooseMonth(delta: number): void {
  emit('update:month', shiftGalleryMonth(props.month, delta))
}

function selectDay(day: string): void {
  if (!day) return
  const value = selectedDate.value === day ? undefined : day
  emit('update:filters', { ...props.filters, date_from: value, date_to: value })
}

function clearDate(): void {
  emit('update:filters', { ...props.filters, date_from: undefined, date_to: undefined })
}

/** 以 1900 为起点按 12 年分页，首尾页对齐农历数据范围（1900–2100）。 */
function yearPageFor(year: number): number {
  return 1900 + Math.floor((year - 1900) / 12) * 12
}
const LAST_YEAR_PAGE = yearPageFor(2100)

/** 打开跳转面板：初始定位在当前月份，默认显示日期网格。 */
function openJump(): void {
  const [year, month] = props.month.split('-').map(Number)
  jumpYear.value = year || 2026
  jumpMonth.value = month || 1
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
}

function showMonthMode(): void {
  jumpMode.value = 'month'
}

function shiftYearPage(delta: number): void {
  const next = yearPage.value + delta
  if (next < 1900 || next > LAST_YEAR_PAGE) return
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
  jumpYear.value = year
  const targetMonth = `${year}-${String(jumpMonth.value).padStart(2, '0')}`
  emit('update:month', targetMonth)
  clearDateOutsideJumpMonth(targetMonth)
  jumpMode.value = 'month'
}

/** 选中月份即跳转到该月并进入日期选择；关闭面板也可保留这次月份跳转。 */
function chooseJumpMonth(month: number): void {
  jumpMonth.value = month
  emit('update:month', jumpMonthKey.value)
  clearDateOutsideJumpMonth(jumpMonthKey.value)
  jumpMode.value = 'day'
}

/** 选中某天：同步顶部月份与日期筛选，然后关闭面板。 */
function selectJumpDay(day: string): void {
  if (!day) return
  const [year, month] = day.split('-').map(Number)
  jumpYear.value = year
  jumpMonth.value = month
  if (props.month !== jumpMonthKey.value) emit('update:month', jumpMonthKey.value)
  emit('update:filters', { ...props.filters, date_from: day, date_to: day })
  closeJump()
}

function jumpToday(): void {
  selectJumpDay(today.value)
}

watch([() => props.month, () => props.revision], () => { void load() }, { immediate: true })
watch(() => [auth.orgid, auth.user?.business_id, auth.sessionVersion], () => {
  today.value = galleryChinaDay()
  void load()
})
/** 跨日或后台新增图片后自动刷新“今天”与每日数量；页面不可见时跳过请求。 */
timer = window.setInterval(() => {
  if (document.visibilityState !== 'visible') return
  today.value = galleryChinaDay()
  void load()
}, 30_000)
onBeforeUnmount(() => {
  requestVersion += 1
  if (timer !== undefined) window.clearInterval(timer)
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
    data-content-zoom-ignore
  >
    <header class="calendar-search-heading">
      <div class="calendar-search-month">
        <button type="button" class="calendar-search-nav" :aria-label="t('gallery.library.previousMonth')" :title="t('gallery.library.previousMonth')" @click="chooseMonth(-1)">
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
        <button type="button" class="calendar-search-nav" :aria-label="t('gallery.library.nextMonth')" :title="t('gallery.library.nextMonth')" @click="chooseMonth(1)">
          <el-icon aria-hidden="true"><ArrowRight /></el-icon>
        </button>
      </div>
      <button type="button" class="calendar-search-all-dates" @click="clearDate">{{ t('gallery.library.allDates') }}</button>
    </header>

    <div class="calendar-search-week" aria-hidden="true"><span v-for="day in weekdays" :key="day">{{ day }}</span></div>

    <div class="calendar-search-days" :style="{ '--calendar-weeks': calendarWeeks }">
      <template v-for="(day, index) in visibleCalendar" :key="day || `empty-${index}`">
        <button
          v-if="day"
          type="button"
          class="calendar-search-day"
          :class="{ today: day === today, selected: selectedDate === day }"
          :aria-label="dayLabel(day)"
          :aria-pressed="selectedDate === day"
          :title="dayLabel(day)"
          @click="selectDay(day)"
        >
          <span class="calendar-search-day-content">
            <span class="calendar-search-day-head">
              <strong>{{ Number(day.slice(-2)) }}</strong>
              <small v-if="dayCount(day)">{{ number(dayCount(day)) }}</small>
            </span>
            <span v-if="daySubLabel(day)" class="calendar-search-lunar" :class="{ 'is-festival': isFestivalDay(day) }">{{ daySubLabel(day) }}</span>
          </span>
          <span v-if="!compact && dayFacets.get(day)?.previews?.length" class="calendar-search-previews" aria-hidden="true">
            <InspirationThumbnail v-for="image in dayFacets.get(day)!.previews" :key="image.business_id" :record="image" />
          </span>
        </button>
        <span v-else class="calendar-search-empty" aria-hidden="true" />
      </template>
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
              <button type="button" class="calendar-jump-title-button" @click="showYearMode">{{ t('gallery.library.yearButton', { year: jumpYear }) }}</button>
              <button type="button" class="calendar-jump-title-button" @click="showMonthMode">{{ galleryMonthName(jumpMonth, locale, 'long') }}</button>
            </template>
            <template v-else-if="jumpMode === 'month'">
              <button type="button" class="calendar-jump-title-button" @click="showYearMode">{{ t('gallery.library.yearButton', { year: jumpYear }) }}</button>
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
          <div class="calendar-jump-days" role="group" :aria-label="t('gallery.library.chooseDay')">
            <template v-for="(day, index) in jumpVisibleCalendar" :key="day || `jump-empty-${index}`">
              <button
                v-if="day"
                type="button"
                class="calendar-jump-day"
                :class="{ today: day === today, selected: selectedDate === day }"
                :aria-label="panelDayLabel(day)"
                :aria-pressed="selectedDate === day"
                :title="panelDayLabel(day)"
                @click="selectJumpDay(day)"
              >
                <strong>{{ Number(day.slice(-2)) }}</strong>
                <small v-if="daySubLabel(day)" class="calendar-jump-lunar" :class="{ 'is-festival': isFestivalDay(day) }">{{ daySubLabel(day) }}</small>
              </button>
              <span v-else class="calendar-jump-empty" aria-hidden="true" />
            </template>
          </div>
        </div>

        <div v-else-if="jumpMode === 'month'" class="calendar-jump-grid is-months" role="group" :aria-label="t('gallery.library.chooseMonth')">
          <button
            v-for="month in 12"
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
</template>

<style scoped>
.calendar-search {
  --calendar-gap: 2px;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-sizing: border-box;
  width: 100%;
  max-width: 720px;
  height: 272px;
  min-height: 272px;
  margin: 0 0 4px;
  padding: 8px 10px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--surface-overlay) 78%, transparent);
  box-shadow: var(--soft-shadow);
}
.calendar-search-heading { display: flex; flex: 0 0 28px; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.calendar-search-month { display: flex; align-items: center; gap: 2px; min-width: 0; }
.calendar-search-month h2 { display: flex; min-width: 0; margin: 0; color: var(--ink); font-size: 13px; font-weight: 600; line-height: 1.2; }
/* 年月标题兼作跳转入口：保留 h2 语义，按钮内展示月份与向下箭头；点击后打开年/月/日面板。 */
.calendar-search-month-trigger { display: inline-flex; min-width: 0; max-width: 100%; min-height: 28px; align-items: center; gap: 1px; padding: 0 2px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.calendar-search-month-trigger > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-month-trigger > .el-icon { flex: 0 0 auto; color: var(--muted); font-size: 10px; }
.calendar-search-month-trigger:hover { background: var(--surface-soft); color: var(--ink); }
.calendar-search-month-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.calendar-search-nav { display: grid; width: 28px; height: 28px; flex: 0 0 auto; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-soft); cursor: pointer; }
.calendar-search-nav:hover { background: var(--surface-soft); color: var(--ink); }
.calendar-search-nav .el-icon { font-size: 15px; }
.calendar-search-all-dates { flex: 0 0 auto; min-height: 28px; padding: 0 6px; border: 0; border-radius: 999px; background: transparent; color: var(--accent); font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.calendar-search-all-dates:hover { background: var(--accent-soft); }
.calendar-search-week { display: grid; flex: 0 0 18px; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--calendar-gap); align-items: center; color: var(--muted); font-size: 10px; line-height: 1; text-align: center; }
.calendar-search-days { display: grid; flex: 1 1 0; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-template-rows: repeat(var(--calendar-weeks, 6), minmax(0, 1fr)); gap: var(--calendar-gap); min-width: 0; min-height: 0; }
.calendar-search-day { display: flex; min-width: 0; height: 100%; min-height: 0; flex-direction: column; align-items: stretch; justify-content: space-between; padding: 2px 5px; overflow: hidden; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink-soft); cursor: pointer; text-align: left; }
.calendar-search-day:hover { border-color: color-mix(in srgb, var(--accent) 34%, var(--line)); background: var(--surface-soft); }
.calendar-search-day.today { border-color: var(--accent); }
.calendar-search-day.selected { border-color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }
.calendar-search-day-content { display: flex; min-width: 0; flex-direction: column; gap: 1px; }
.calendar-search-day-head { display: flex; align-items: center; justify-content: space-between; gap: 2px; min-width: 0; }
.calendar-search-day-head strong { color: var(--ink); font-size: 12px; font-weight: 550; line-height: 1.2; }
.calendar-search-day-head small { padding: 0 4px; border-radius: 7px; background: var(--accent-soft); color: var(--accent); font-size: 10px; font-variant-numeric: tabular-nums; line-height: 1.5; white-space: nowrap; }
.calendar-search-day.selected .calendar-search-day-head small { background: color-mix(in srgb, var(--surface) 72%, transparent); }
/* 日期下方农历日/传统节日：节日加粗并使用正文色，普通农历日使用次要色；6 周月份也不溢出。 */
.calendar-search-lunar { overflow: hidden; color: var(--muted); font-size: 9.5px; font-variant-numeric: tabular-nums; line-height: 1.15; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-lunar.is-festival { color: var(--ink); font-weight: 600; }
.calendar-search-day.selected .calendar-search-lunar { color: var(--ink-soft); }
.calendar-search-day.selected .calendar-search-lunar.is-festival { color: var(--ink); }
.calendar-search-previews { display: flex; gap: 2px; min-width: 0; height: 18px; margin-top: 1px; overflow: hidden; }
.calendar-search-previews :deep(.thumbnail-frame) { width: 18px; height: 18px; flex: 0 0 18px; border: 0; border-radius: 4px; box-shadow: none; background: var(--surface-muted); }
.calendar-search-previews :deep(.thumbnail-image) { width: 100%; height: 100%; object-fit: cover; }
/* 6 周月份行高最小：桌面端隐藏每日预览，为农历/节日文字让出空间；4/5 周月份仍保留预览。 */
.calendar-search.is-compact .calendar-search-previews { display: none; }
.calendar-search-empty { height: 100%; min-height: 0; border-radius: 8px; }
.calendar-search.is-loading .calendar-search-days,
.calendar-search.is-loading .calendar-search-week { opacity: .55; }
.calendar-search-status { position: absolute; inset: 42px 10px 10px; display: grid; place-items: center; align-content: center; gap: 8px; padding: 12px; border-radius: 10px; background: color-mix(in srgb, var(--surface) 94%, transparent); color: var(--muted); font-size: 12px; text-align: center; }
.calendar-search-status button { min-height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); color: var(--accent); font: inherit; font-size: 12px; cursor: pointer; }
.calendar-search-day:focus-visible,
.calendar-search-nav:focus-visible,
.calendar-search-all-dates:focus-visible,
.calendar-search-status button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (min-width: 701px) {
  .calendar-search { --calendar-gap: 4px; height: 348px; min-height: 348px; gap: 6px; padding: 12px 16px; }
  .calendar-search-heading { flex-basis: 32px; }
  .calendar-search-month h2 { font-size: 15px; }
  .calendar-search-month-trigger { min-height: 32px; }
  .calendar-search-nav { width: 32px; height: 32px; }
  .calendar-search-nav .el-icon { font-size: 17px; }
  .calendar-search-week { flex-basis: 20px; font-size: 11px; }
  .calendar-search-day { padding: 2px 6px; border-radius: 10px; }
  .calendar-search-day-head strong { font-size: 12px; }
  .calendar-search-lunar { font-size: 10px; }
  .calendar-search-previews { height: 16px; }
  .calendar-search-previews :deep(.thumbnail-frame) { width: 16px; height: 16px; flex-basis: 16px; border-radius: 4px; }
}
/* 年月日跳转面板：Teleport 到 body，仍继承组件 scoped 样式与全站主题令牌。 */
.calendar-jump-layer { position: fixed; inset: 0; z-index: 70; background: rgb(0 0 0 / 22%); -webkit-tap-highlight-color: transparent; }
.calendar-jump-panel { position: fixed; display: flex; flex-direction: column; gap: 10px; max-height: calc(100dvh - 24px); padding: 12px; overflow-y: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--surface-overlay); color: var(--ink); box-shadow: var(--shadow); outline: none; overscroll-behavior: contain; }
.calendar-jump-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.calendar-jump-heading { display: flex; min-width: 0; align-items: center; gap: 2px; }
.calendar-jump-title-button { min-height: 32px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; color: var(--accent); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; white-space: nowrap; }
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
.calendar-jump-day { display: flex; min-width: 0; height: 42px; flex-direction: column; align-items: center; justify-content: center; gap: 1px; padding: 2px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink-soft); cursor: pointer; }
.calendar-jump-day strong { color: var(--ink); font-size: 13px; font-weight: 550; line-height: 1.1; }
.calendar-jump-day:hover { background: var(--surface-soft); }
.calendar-jump-day.today { border-color: var(--accent); }
.calendar-jump-day.selected { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.calendar-jump-day.selected strong { color: var(--on-accent); }
.calendar-jump-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 8.5px; line-height: 1.1; text-overflow: ellipsis; white-space: nowrap; }
.calendar-jump-lunar.is-festival { color: var(--ink); font-weight: 600; }
.calendar-jump-day.selected .calendar-jump-lunar { color: color-mix(in srgb, var(--on-accent) 86%, transparent); }
.calendar-jump-day.selected .calendar-jump-lunar.is-festival { color: var(--on-accent); }
.calendar-jump-empty { height: 42px; }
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
.calendar-jump-today:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .calendar-search-day, .calendar-search-nav, .calendar-search-all-dates { transition: none; }
}
</style>
