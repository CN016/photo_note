<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import {
  galleryCalendarDays,
  galleryCalendarWeekCount,
  galleryChinaDay,
  galleryMonthLabel,
  galleryWeekdayLabels,
  shiftGalleryMonth,
} from '../galleryCalendar'
import { galleryDaySubLabel, galleryLunarDayLabel } from '../galleryLunar'
import { formatProjectDay } from '../projects/projectCalendar'

/**
 * 策划列表顶部的拍摄日历：按拍摄开始时间（北京时间）展示每天有多少个策划订单。
 * 视觉与灵感库日历同款（272px / 348px 固定高度、按实际周数铺满、每日数量底部居中胶囊），
 * 但不提供年月日跳转面板。每日数量由页面全量加载后在本地聚合传入，
 * 本组件只负责月份网格与日期点击，切换月份不会触发接口请求。
 * 再次点击已选日期会回传空字符串取消筛选，由页面据此清除日期条件与提示胶囊。
 */
const props = defineProps<{
  /** 当前展示月份，格式 YYYY-MM。 */
  month: string
  /** 已选拍摄日期（YYYY-MM-DD）；空字符串表示未按日期筛选。 */
  selectedDate?: string
  /** 每日策划数量，键为北京时间日期；缺失或为 0 时不显示数量胶囊。 */
  counts?: Record<string, number>
  /** 全量数据加载中；仅做视觉弱化，月切换与点击不受影响。 */
  loading?: boolean
}>()
const emit = defineEmits<{
  'update:month': [value: string]
  'update:selectedDate': [value: string]
}>()
const { t, locale } = useI18n({ useScope: 'global' })
/** “今天”按北京时间确定一次；日历通常不会跨日停留，无需额外计时器。 */
const today = galleryChinaDay()
const calendar = computed(() => galleryCalendarDays(props.month))
/** 当月实际周数（4～6 行）；日期网格只渲染这些周并等分固定高度，5 周月份不留第 6 行空白。 */
const calendarWeeks = computed(() => galleryCalendarWeekCount(props.month))
const visibleCalendar = computed(() => calendar.value.slice(0, calendarWeeks.value * 7))
const weekdays = computed(() => galleryWeekdayLabels(locale.value))
const monthLabel = computed(() => galleryMonthLabel(props.month, locale.value))
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)

function dayCount(day: string): number {
  return props.counts?.[day] || 0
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

/** 读屏标签包含本地化公历日期、农历/节日与当天策划数；日期与数量均按 locale 格式化，英文数量处理单复数。 */
function dayLabel(day: string): string {
  const sub = daySubTitle(day)
  const count = dayCount(day)
  const date = [formatProjectDay(day, locale.value), sub].filter(Boolean).join(' · ')
  const countLabel = t('projects.calendar.dayCount', { count: number(count) }, count)
  return t('projects.calendar.dayLabel', { date, count: countLabel })
}

/** 仅切换日历月份；是否清除已选日期由页面在月份变化时判断，日期选择不会自动改变。 */
function chooseMonth(delta: number): void {
  emit('update:month', shiftGalleryMonth(props.month, delta))
}

/** 点击某天选中该日；再次点击已选日回传空字符串，取消日期筛选。 */
function selectDay(day: string): void {
  if (!day) return
  emit('update:selectedDate', props.selectedDate === day ? '' : day)
}
</script>

<template>
  <section
    class="project-calendar"
    :class="{ 'is-loading': loading, 'is-compact': calendarWeeks >= 6 }"
    :aria-label="t('projects.calendar.label')"
    :aria-busy="loading"
    data-content-zoom-ignore
    :style="{ '--calendar-weeks': calendarWeeks }"
  >
    <header class="project-calendar-heading">
      <div class="project-calendar-month">
        <button type="button" class="project-calendar-nav" :aria-label="t('projects.calendar.previousMonth')" :title="t('projects.calendar.previousMonth')" @click="chooseMonth(-1)">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
        </button>
        <h2>{{ monthLabel }}</h2>
        <button type="button" class="project-calendar-nav" :aria-label="t('projects.calendar.nextMonth')" :title="t('projects.calendar.nextMonth')" @click="chooseMonth(1)">
          <el-icon aria-hidden="true"><ArrowRight /></el-icon>
        </button>
      </div>
    </header>

    <div class="project-calendar-week" aria-hidden="true"><span v-for="day in weekdays" :key="day">{{ day }}</span></div>

    <div class="project-calendar-days">
      <template v-for="(day, index) in visibleCalendar" :key="day || `empty-${index}`">
        <button
          v-if="day"
          type="button"
          class="project-calendar-day"
          :class="{ today: day === today, selected: selectedDate === day }"
          :aria-label="dayLabel(day)"
          :aria-pressed="selectedDate === day"
          :title="dayLabel(day)"
          @click="selectDay(day)"
        >
          <span class="project-calendar-day-content">
            <span class="project-calendar-day-head"><strong>{{ Number(day.slice(-2)) }}</strong></span>
            <span v-if="daySubLabel(day)" class="project-calendar-lunar" :class="{ 'is-festival': isFestivalDay(day) }">{{ daySubLabel(day) }}</span>
          </span>
          <!-- 每日策划数量独立成行，居中于日期格底部；0 不显示，避免空格被误读为“有数据”。 -->
          <small v-if="dayCount(day)" class="project-calendar-day-count">{{ number(dayCount(day)) }}</small>
        </button>
        <span v-else class="project-calendar-empty" aria-hidden="true" />
      </template>
    </div>
  </section>
</template>

<style scoped>
/* 日历时按当月实际周数计算高度，便于把更多移动端空间留给策划卡片，同时保留农历和每日数量。 */
.project-calendar {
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
  margin: 0;
  padding: var(--calendar-pad-y) var(--calendar-pad-x);
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--surface-overlay) 78%, transparent);
  box-shadow: var(--soft-shadow);
}
/* 年月标题居中，左右箭头紧贴标题两侧；标题只展示月份，不提供跳转面板。 */
.project-calendar-heading { display: flex; flex: 0 0 var(--calendar-heading); align-items: center; justify-content: center; gap: 8px; min-width: 0; }
.project-calendar-month { display: flex; align-items: center; gap: 2px; min-width: 0; }
.project-calendar-month h2 { display: flex; min-width: 0; margin: 0; overflow: hidden; color: var(--ink); font-size: 12.5px; font-weight: 600; line-height: 1.1; text-overflow: ellipsis; white-space: nowrap; }
.project-calendar-nav { display: grid; width: 24px; height: 24px; flex: 0 0 auto; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-soft); cursor: pointer; transition: background-color .18s ease, color .18s ease; }
.project-calendar-nav:hover { background: var(--surface-soft); color: var(--ink); }
.project-calendar-nav .el-icon { font-size: 13px; }
.project-calendar-week { display: grid; flex: 0 0 var(--calendar-week); grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--calendar-gap); align-items: center; color: var(--muted); font-size: 9px; line-height: 1; text-align: center; }
.project-calendar-days { display: grid; flex: 1 1 0; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-template-rows: repeat(var(--calendar-weeks, 6), minmax(0, 1fr)); gap: var(--calendar-gap); min-width: 0; min-height: 0; }
/* 日期与农历/节日在上，每日策划数量独立成行并居中于日期格底部；所有内容压缩到一行高度内。 */
.project-calendar-day { display: grid; min-width: 0; height: 100%; min-height: 0; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto; align-content: space-between; padding: 1px 4px; overflow: hidden; border: 1px solid var(--line); border-radius: 7px; background: var(--surface); color: var(--ink-soft); cursor: pointer; text-align: left; transition: background-color .18s ease, border-color .18s ease, box-shadow .18s ease; }
.project-calendar-day:hover { border-color: color-mix(in srgb, var(--accent) 34%, var(--line)); background: var(--surface-soft); }
.project-calendar-day.today { border-color: var(--accent); }
.project-calendar-day.selected { border-color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }
.project-calendar-day-content { display: flex; min-width: 0; grid-column: 1; grid-row: 1; flex-direction: column; gap: 0; }
.project-calendar-day-head { display: flex; min-width: 0; align-items: center; }
.project-calendar-day-head strong { color: var(--ink); font-size: 10.5px; font-weight: 550; line-height: 1; }
.project-calendar-day-count { display: inline-flex; grid-column: 1; grid-row: 2; align-self: end; justify-self: center; align-items: center; justify-content: center; padding: 0 2px; border-radius: 6px; background: var(--accent-soft); color: var(--accent); font-size: 8px; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
.project-calendar-day.selected .project-calendar-day-count { background: color-mix(in srgb, var(--surface) 72%, transparent); }
/* 日期下方农历日/传统节日：节日加粗并使用正文色，普通农历日使用次要色；6 周月份也不溢出。 */
.project-calendar-lunar { overflow: hidden; color: var(--muted); font-size: 7px; font-variant-numeric: tabular-nums; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
.project-calendar-lunar.is-festival { color: var(--ink); font-weight: 600; }
.project-calendar-day.selected .project-calendar-lunar { color: var(--ink-soft); }
.project-calendar-day.selected .project-calendar-lunar.is-festival { color: var(--ink); }
.project-calendar-empty { height: 100%; min-height: 0; border-radius: 8px; }
.project-calendar.is-loading .project-calendar-days,
.project-calendar.is-loading .project-calendar-week { opacity: .55; }
.project-calendar-day:focus-visible,
.project-calendar-nav:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* 6 周月份移动端行高最紧：进一步收紧字号与上下内边距，保证日期、农历/节日与策划数量都不溢出。 */
@media (max-width: 700px) {
  .project-calendar.is-compact .project-calendar-day { padding: 0 4px; }
  .project-calendar.is-compact .project-calendar-day-head strong { font-size: 10px; line-height: 1; }
  .project-calendar.is-compact .project-calendar-lunar { font-size: 6.5px; line-height: 1; }
  .project-calendar.is-compact .project-calendar-day-count { font-size: 7.5px; line-height: 1; }
}
@media (min-width: 701px) {
  .project-calendar { --calendar-gap: 4px; --calendar-heading: 28px; --calendar-week: 16px; --calendar-row: 34px; --calendar-pad-y: 8px; --calendar-pad-x: 12px; gap: 2px; }
  .project-calendar-month h2 { font-size: 14px; }
  .project-calendar-nav { width: 28px; height: 28px; }
  .project-calendar-nav .el-icon { font-size: 17px; }
  .project-calendar-week { font-size: 10px; }
  .project-calendar-day { padding: 2px 5px; border-radius: 9px; }
  .project-calendar-day-head strong { font-size: 12px; }
  .project-calendar-day-count { padding: 0 3px; font-size: 9.5px; line-height: 1.1; }
  .project-calendar-lunar { font-size: 8.5px; line-height: 1.05; }
  /* 桌面 6 周月份行高约 34px，收紧三行文字与内边距。 */
  .project-calendar.is-compact .project-calendar-day { padding: 1px 5px; }
  .project-calendar.is-compact .project-calendar-day-head strong { font-size: 11px; line-height: 1.05; }
  .project-calendar.is-compact .project-calendar-lunar { font-size: 8px; line-height: 1.05; }
  .project-calendar.is-compact .project-calendar-day-count { font-size: 9px; line-height: 1.05; }
}
@media (prefers-reduced-motion: reduce) {
  .project-calendar-day, .project-calendar-nav { transition: none; }
}
</style>
