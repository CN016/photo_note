<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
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
  galleryMonthRange,
  gallerySelectedDay,
  galleryWeekdayLabels,
  shiftGalleryMonth,
} from '../galleryCalendar'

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

function dayCount(day: string): number {
  return dayFacets.value.get(day)?.count || 0
}

function dayLabel(day: string): string {
  return `${day} ${t('gallery.library.images', { count: number(dayCount(day)) })}`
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
})
</script>

<template>
  <section
    class="calendar-search"
    :class="{ 'is-loading': loading }"
    :aria-label="t('gallery.library.calendarSearch')"
    :aria-busy="loading"
    data-content-zoom-ignore
  >
    <header class="calendar-search-heading">
      <div class="calendar-search-month">
        <button type="button" class="calendar-search-nav" :aria-label="t('gallery.library.previousMonth')" :title="t('gallery.library.previousMonth')" @click="chooseMonth(-1)">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
        </button>
        <h2>{{ monthLabel }}</h2>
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
          @click="selectDay(day)"
        >
          <span class="calendar-search-day-head">
            <strong>{{ Number(day.slice(-2)) }}</strong>
            <small v-if="dayCount(day)">{{ number(dayCount(day)) }}</small>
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
.calendar-search-month h2 { margin: 0; overflow: hidden; color: var(--ink); font-size: 13px; font-weight: 600; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
.calendar-search-nav { display: grid; width: 28px; height: 28px; flex: 0 0 auto; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-soft); cursor: pointer; }
.calendar-search-nav:hover { background: var(--surface-soft); color: var(--ink); }
.calendar-search-nav .el-icon { font-size: 15px; }
.calendar-search-all-dates { flex: 0 0 auto; min-height: 28px; padding: 0 6px; border: 0; border-radius: 999px; background: transparent; color: var(--accent); font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.calendar-search-all-dates:hover { background: var(--accent-soft); }
.calendar-search-week { display: grid; flex: 0 0 18px; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--calendar-gap); align-items: center; color: var(--muted); font-size: 10px; line-height: 1; text-align: center; }
.calendar-search-days { display: grid; flex: 1 1 0; grid-template-columns: repeat(7, minmax(0, 1fr)); grid-template-rows: repeat(var(--calendar-weeks, 6), minmax(0, 1fr)); gap: var(--calendar-gap); min-width: 0; min-height: 0; }
.calendar-search-day { display: flex; min-width: 0; height: 100%; min-height: 0; flex-direction: column; align-items: stretch; justify-content: space-between; padding: 4px 5px; overflow: hidden; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink-soft); cursor: pointer; text-align: left; }
.calendar-search-day:hover { border-color: color-mix(in srgb, var(--accent) 34%, var(--line)); background: var(--surface-soft); }
.calendar-search-day.today { border-color: var(--accent); }
.calendar-search-day.selected { border-color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }
.calendar-search-day-head { display: flex; align-items: center; justify-content: space-between; gap: 2px; min-width: 0; }
.calendar-search-day-head strong { color: var(--ink); font-size: 12px; font-weight: 550; line-height: 1.2; }
.calendar-search-day-head small { padding: 0 4px; border-radius: 7px; background: var(--accent-soft); color: var(--accent); font-size: 10px; font-variant-numeric: tabular-nums; line-height: 1.5; white-space: nowrap; }
.calendar-search-day.selected .calendar-search-day-head small { background: color-mix(in srgb, var(--surface) 72%, transparent); }
.calendar-search-previews { display: flex; gap: 2px; min-width: 0; height: 18px; margin-top: 2px; overflow: hidden; }
.calendar-search-previews :deep(.thumbnail-frame) { width: 18px; height: 18px; flex: 0 0 18px; border: 0; border-radius: 4px; box-shadow: none; background: var(--surface-muted); }
.calendar-search-previews :deep(.thumbnail-image) { width: 100%; height: 100%; object-fit: cover; }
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
  .calendar-search-nav { width: 32px; height: 32px; }
  .calendar-search-nav .el-icon { font-size: 17px; }
  .calendar-search-week { flex-basis: 20px; font-size: 11px; }
  .calendar-search-day { padding: 3px 6px; border-radius: 10px; }
  .calendar-search-day-head strong { font-size: 12px; }
  .calendar-search-previews { height: 16px; }
  .calendar-search-previews :deep(.thumbnail-frame) { width: 16px; height: 16px; flex-basis: 16px; border-radius: 4px; }
}
@media (prefers-reduced-motion: reduce) {
  .calendar-search-day, .calendar-search-nav, .calendar-search-all-dates { transition: none; }
}
</style>
