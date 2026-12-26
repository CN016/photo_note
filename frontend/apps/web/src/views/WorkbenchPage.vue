<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowRight, Box, Calendar, ChatDotRound, Notebook, Plus, Search, TopRight } from '@element-plus/icons-vue'
import BrandMark from '../components/BrandMark.vue'
import ContentZoom from '../components/ContentZoom.vue'
import { api } from '../api/client'
import { useAuthStore } from '../stores/auth'
import { chinaDateKey } from '../schedule/scheduleUtils'
import { navigationDrawer, setNavigationDrawer } from '../navigationDrawer'

const { t, locale } = useI18n()
const auth = useAuthStore()

/** 首页只保留灵感库、拍摄策划与少量模块入口，数据项与读取动作一一对应。 */
type MetricKey = 'inspirations' | 'projects' | 'portfolios' | 'delivery' | 'plans' | 'schedule' | 'messages'
type Metric = { value: number | null; failed: boolean }
type UnitKey = 'inspiration' | 'plan' | 'delivery' | 'portfolio' | 'unread'
const metrics = ref<Partial<Record<MetricKey, Metric>>>({})
const loading = ref(false)
let version = 0
const scope = () => `${auth.sessionID}:${auth.orgid}:${auth.sessionVersion}:${auth.user?.business_id ?? ''}`
const now = new Date()

/** 数字与单位分开格式化，英文单位由 Intl.PluralRules 选择单复数，中文保持固定量词。 */
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const greeting = computed(() => {
  const hour = now.getHours()
  return t(hour < 12 ? 'workbench.greetingMorning' : hour < 18 ? 'workbench.greetingAfternoon' : 'workbench.greetingEvening')
})
/** 日期由当前 locale 的 Intl 输出，再拼接同一视觉分隔符，不写死月份与星期文案。 */
const todayLabel = computed(() => {
  const date = new Intl.DateTimeFormat(locale.value, { month: 'long', day: 'numeric' }).format(now)
  const weekday = new Intl.DateTimeFormat(locale.value, { weekday: 'short' }).format(now)
  return `${date} · ${weekday}`
})

const count = (key: MetricKey) => metrics.value[key]?.value ?? null
const failed = (key: MetricKey) => metrics.value[key]?.failed === true
const pending = (key: MetricKey) => {
  const item = metrics.value[key]
  return !item || (item.value === null && !item.failed)
}
const displayCount = (key: MetricKey) => {
  const value = count(key)
  return value === null ? '—' : number(value)
}
const unit = (key: UnitKey, value: number | null) => {
  if (value === null) return ''
  const form = new Intl.PluralRules(locale.value).select(value) === 'one' ? 'one' : 'other'
  return t(`workbench.units.${key}.${form}`)
}
const hasFailures = computed(() => Object.values(metrics.value).some(item => item?.failed))
const openNavigation = () => setNavigationDrawer(true)

const fitTopbar = ref<HTMLElement>()
const fitStage = ref<HTMLElement>()
const fitContent = ref<HTMLElement>()
let fitObserver: ResizeObserver | null = null
let mobileNavigation: HTMLElement | null = null
let fitQueued = false
let fitAlive = false

/**
 * 移动端以 430 宽度作为设计稿，先测量页面自然高度和顶部栏至底部导航之间的实际空间，
 * 再用最小比例同时适配宽高。顶部栏、底部导航保持原尺寸和安全区，工作台内容一屏完整显示。
 */
function fitWorkbench() {
  const topbar = fitTopbar.value, stage = fitStage.value, content = fitContent.value
  if (!topbar || !stage || !content) return
  if (!window.matchMedia('(max-width: 768px)').matches) {
    content.style.setProperty('--wb-content-scale', '1')
    return
  }
  mobileNavigation ??= document.querySelector<HTMLElement>('.mobile-navigation-bar.workbench-mobile-nav')
  // 用布局尺寸而不是动画中的矩形，避免页面/底栏路由转场尚未结束就把可用高度算成负数。
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight
  const topbarHeight = topbar.offsetHeight || 44
  const navHeight = mobileNavigation?.offsetHeight || 70
  const navBottom = mobileNavigation ? Number.parseFloat(getComputedStyle(mobileNavigation).bottom) || 18 : 18
  const availableHeight = viewportHeight - topbarHeight - navHeight - navBottom - 12
  const naturalHeight = content.offsetHeight
  const stageWidth = stage.clientWidth
  if (stageWidth <= 0 || availableHeight <= 0 || naturalHeight <= 0) return
  const scale = Math.min(1, stageWidth / 430, availableHeight / naturalHeight)
  content.style.setProperty('--wb-content-scale', String(Math.max(0.05, scale)))
}
function scheduleFit() {
  if (!fitAlive || fitQueued) return
  fitQueued = true
  queueMicrotask(() => { fitQueued = false; fitWorkbench() })
}

/** 各模块独立读取，失败显示不可用而非伪造零；账号或空间变化后丢弃迟到响应。 */
async function loadSummary() {
  const current = ++version, identity = scope()
  const month = chinaDateKey().slice(0, 7)
  const [year, monthNumber] = month.split('-').map(Number)
  const from = `${month}-01`
  const to = `${month}-${new Date(year!, monthNumber!, 0).getDate()}`
  loading.value = true
  metrics.value = {
    inspirations: { value: null, failed: false },
    projects: { value: null, failed: false },
    portfolios: { value: null, failed: false },
    delivery: { value: null, failed: false },
    plans: { value: null, failed: false },
    schedule: { value: null, failed: false },
    messages: { value: null, failed: false },
  }
  const definitions: Array<{ key: MetricKey; load: () => Promise<number> }> = [
    { key: 'inspirations', load: async () => (await api.inspirations(1, 1)).total },
    { key: 'projects', load: async () => (await api.projects(1, 1)).total },
    { key: 'portfolios', load: async () => (await api.portfolios()).items.length },
    { key: 'delivery', load: async () => (await api.deliveryList()).items.length },
    { key: 'plans', load: async () => (await api.plans()).items.filter(item => item.status === 'active').length },
    { key: 'schedule', load: async () => (await api.scheduleItems(from, to)).items.length },
    { key: 'messages', load: async () => (await api.unreadNotificationCount()).unread_count },
  ]
  await Promise.allSettled(definitions.map(async definition => {
    try {
      const value = await definition.load()
      if (current === version && identity === scope()) metrics.value[definition.key] = { value, failed: false }
    } catch {
      if (current === version && identity === scope()) metrics.value[definition.key] = { value: null, failed: true }
    }
  }))
  if (current === version && identity === scope()) loading.value = false
}

watch(scope, () => { void loadSummary() }, { immediate: true })
onMounted(() => {
  fitAlive = true
  mobileNavigation = document.querySelector<HTMLElement>('.mobile-navigation-bar.workbench-mobile-nav')
  fitObserver = new ResizeObserver(scheduleFit)
  if (fitTopbar.value) fitObserver.observe(fitTopbar.value)
  if (fitStage.value) fitObserver.observe(fitStage.value)
  if (fitContent.value) fitObserver.observe(fitContent.value)
  if (mobileNavigation) fitObserver.observe(mobileNavigation)
  window.addEventListener('resize', scheduleFit)
  window.visualViewport?.addEventListener('resize', scheduleFit)
  void document.fonts.ready.then(() => { if (fitAlive) scheduleFit() })
  void nextTick(scheduleFit)
})
onBeforeUnmount(() => {
  version += 1
  fitAlive = false
  fitObserver?.disconnect()
  window.removeEventListener('resize', scheduleFit)
  window.visualViewport?.removeEventListener('resize', scheduleFit)
})
</script>

<template>
  <div class="workbench-page">
    <header ref="fitTopbar" class="wb-topbar">
      <RouterLink class="wb-brand" to="/workbench">
        <BrandMark size="small" />
        <strong>{{ t('common.brand') }}</strong>
      </RouterLink>
      <RouterLink class="wb-search" to="/inspirations" :aria-label="t('workbench.searchInspirations')" :title="t('workbench.searchInspirations')">
        <el-icon aria-hidden="true"><Search /></el-icon>
      </RouterLink>
    </header>

    <div ref="fitStage" class="wb-fit">
      <ContentZoom>
        <main ref="fitContent" id="main-content" class="wb-main" :aria-busy="loading">
          <header class="wb-greeting">
            <h1>{{ greeting }}</h1>
            <span class="wb-date">{{ todayLabel }}</span>
          </header>
          <p v-if="hasFailures" class="wb-notice" role="status">
            <span>{{ t('workbench.partialUnavailable') }}</span>
            <button type="button" :disabled="loading" @click="loadSummary">{{ t('common.retry') }}</button>
          </p>

          <div class="wb-primary">
            <RouterLink class="wb-hero" to="/inspirations">
              <span class="wb-hero-art" aria-hidden="true"></span>
              <span class="wb-hero-content">
                <span class="wb-hero-top">
                  <span class="wb-hero-label">{{ t('common.inspirations') }}</span>
                  <span class="wb-hero-arrow" aria-hidden="true"><el-icon><TopRight /></el-icon></span>
                </span>
                <span class="wb-hero-count">
                  <span v-if="pending('inspirations')" class="wb-skeleton wb-skeleton-hero" aria-hidden="true"></span>
                  <template v-else>
                    <strong>{{ displayCount('inspirations') }}</strong>
                    <span v-if="!failed('inspirations')" class="wb-hero-unit">{{ unit('inspiration', count('inspirations')) }}</span>
                  </template>
                </span>
              </span>
            </RouterLink>

            <section class="wb-plan" aria-labelledby="wb-plan-title">
              <div class="wb-plan-head">
                <RouterLink id="wb-plan-title" class="wb-plan-title" to="/projects">
                  {{ t('common.projects') }}
                  <el-icon aria-hidden="true"><ArrowRight /></el-icon>
                </RouterLink>
                <RouterLink class="wb-create" to="/projects?create=1">
                  <el-icon aria-hidden="true"><Plus /></el-icon>
                  {{ t('workbench.newPlan') }}
                </RouterLink>
              </div>
              <div class="wb-plan-body">
                <div class="wb-plan-count">
                  <span v-if="pending('projects')" class="wb-skeleton wb-skeleton-plan" aria-hidden="true"></span>
                  <template v-else>
                    <strong>{{ displayCount('projects') }}</strong>
                    <span v-if="!failed('projects')" class="wb-plan-unit">{{ unit('plan', count('projects')) }}</span>
                  </template>
                </div>
                <div class="wb-plan-art" aria-hidden="true"><span class="wb-plan-sheet"></span></div>
              </div>
            </section>
          </div>

          <section class="wb-more" aria-labelledby="wb-more-title">
            <header class="wb-more-head">
              <h2 id="wb-more-title">{{ t('workbench.more') }}</h2>
              <button type="button" class="wb-all" aria-controls="app-navigation-drawer" :aria-expanded="navigationDrawer.progress > 0" @click="openNavigation">
                {{ t('workbench.allModules') }}
                <el-icon aria-hidden="true"><ArrowRight /></el-icon>
              </button>
            </header>
            <nav class="wb-more-list" :aria-label="t('workbench.moreModules')">
              <RouterLink class="wb-more-row" to="/delivery">
                <span class="wb-row-icon"><el-icon aria-hidden="true"><Box /></el-icon></span>
                <span class="wb-row-label">{{ t('common.delivery') }}</span>
                <span class="wb-row-meta">
                  <span v-if="pending('delivery')" class="wb-skeleton wb-skeleton-inline" aria-hidden="true"></span>
                  <template v-else>{{ displayCount('delivery') }} <span v-if="!failed('delivery')">{{ unit('delivery', count('delivery')) }}</span></template>
                </span>
                <span class="wb-row-arrow" aria-hidden="true"><el-icon><ArrowRight /></el-icon></span>
              </RouterLink>
              <RouterLink class="wb-more-row" to="/portfolios">
                <span class="wb-row-icon"><el-icon aria-hidden="true"><Notebook /></el-icon></span>
                <span class="wb-row-label">{{ t('common.portfolios') }}</span>
                <span class="wb-row-meta">
                  <span v-if="pending('portfolios')" class="wb-skeleton wb-skeleton-inline" aria-hidden="true"></span>
                  <template v-else>{{ displayCount('portfolios') }} <span v-if="!failed('portfolios')">{{ unit('portfolio', count('portfolios')) }}</span></template>
                </span>
                <span class="wb-row-arrow" aria-hidden="true"><el-icon><ArrowRight /></el-icon></span>
              </RouterLink>
              <RouterLink class="wb-more-row" to="/messages">
                <span class="wb-row-icon">
                  <el-icon aria-hidden="true"><ChatDotRound /></el-icon>
                  <span v-if="(count('messages') ?? 0) > 0" class="wb-unread-dot" aria-hidden="true"></span>
                </span>
                <span class="wb-row-label">{{ t('workbench.messagesShort') }}</span>
                <span class="wb-row-meta">
                  <span v-if="pending('messages')" class="wb-skeleton wb-skeleton-inline" aria-hidden="true"></span>
                  <template v-else>{{ displayCount('messages') }} <span v-if="!failed('messages')">{{ unit('unread', count('messages')) }}</span></template>
                </span>
                <span class="wb-row-arrow" aria-hidden="true"><el-icon><ArrowRight /></el-icon></span>
              </RouterLink>
              <RouterLink class="wb-more-row wb-more-row-detail" to="/schedule">
                <span class="wb-row-icon"><el-icon aria-hidden="true"><Calendar /></el-icon></span>
                <span class="wb-row-copy">
                  <span class="wb-row-label">{{ t('workbench.schedulePlans') }}</span>
                  <span class="wb-row-meta wb-row-stats">
                    <span>{{ t('workbench.scheduleShort') }}
                      <span v-if="pending('schedule')" class="wb-skeleton wb-skeleton-inline" aria-hidden="true"></span>
                      <b v-else>{{ displayCount('schedule') }}</b>
                    </span>
                    <span class="wb-row-dot" aria-hidden="true">·</span>
                    <span>{{ t('workbench.planShort') }}
                      <span v-if="pending('plans')" class="wb-skeleton wb-skeleton-inline" aria-hidden="true"></span>
                      <b v-else>{{ displayCount('plans') }}</b>
                    </span>
                  </span>
                </span>
                <span class="wb-row-arrow" aria-hidden="true"><el-icon><ArrowRight /></el-icon></span>
              </RouterLink>
            </nav>
          </section>
        </main>
      </ContentZoom>
    </div>
  </div>
</template>

<style scoped>
/* Apple SwiftUI / HIG 视觉：系统字体、语义层级、44pt 触控区、材质卡片与分组列表。 */
.workbench-page { position: relative; isolation: isolate; min-height: 100svh; overflow-x: clip; background: var(--wb-page-bg); color: var(--wb-ink); font-family: var(--wb-font); font-size: 17px; line-height: 1.35; -webkit-font-smoothing: antialiased; }
.wb-topbar { display: none; }
.wb-fit { display: contents; }
.wb-main { width: min(calc(100vw - 310px), 760px); min-height: 100svh; margin: 0 auto; padding: 56px 0 88px; }
.wb-greeting { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 6px 16px; margin-bottom: 18px; }
.wb-greeting h1 { margin: 0; color: var(--wb-ink); font-family: var(--wb-font); font-size: clamp(34px, 3.4vw, 44px); line-height: 1.08; font-weight: 700; letter-spacing: -.045em; }
.wb-date { flex: 0 0 auto; margin-bottom: 4px; color: var(--wb-muted); font-size: 15px; font-weight: 400; letter-spacing: -.005em; white-space: nowrap; }
.wb-notice { display: flex; min-height: 44px; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; padding: 0 14px; border: 1px solid var(--wb-line); border-radius: 14px; background: var(--wb-surface); color: var(--wb-ink-soft); font-size: 13px; -webkit-backdrop-filter: blur(20px) saturate(150%); backdrop-filter: blur(20px) saturate(150%); }
.wb-notice button { flex: none; min-height: 44px; padding: 0 2px; border: 0; background: transparent; color: var(--wb-accent); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.wb-notice button:disabled { opacity: .45; }
.wb-primary { display: grid; gap: 16px; }

.wb-hero { position: relative; display: block; height: 224px; overflow: hidden; isolation: isolate; border-radius: 28px; background: var(--wb-sky); box-shadow: var(--wb-hero-shadow); color: var(--wb-hero-ink); text-decoration: none; transition: transform .32s var(--ease-spring), box-shadow .32s var(--ease-spring); }
.wb-hero::after { position: absolute; z-index: 3; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--wb-hero-edge); content: ""; pointer-events: none; }
.wb-hero:active { transform: scale(.992); }
.wb-hero-art { position: absolute; z-index: 0; inset: 0; background: var(--wb-hero-art); }
.wb-hero-art::after { position: absolute; inset: 0; background-image: var(--glass-noise); background-size: 256px 256px; mix-blend-mode: soft-light; opacity: .20; content: ""; }
.wb-hero-content { position: relative; z-index: 2; display: flex; height: 100%; flex-direction: column; justify-content: space-between; padding: 22px 24px 20px; }
.wb-hero-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.wb-hero-label { color: var(--wb-hero-ink); font-size: 17px; font-weight: 600; letter-spacing: -.015em; }
.wb-hero-arrow { display: grid; width: 40px; height: 40px; flex: none; place-items: center; border-radius: 50%; background: color-mix(in srgb, #fff 88%, transparent); box-shadow: 0 4px 12px rgb(11 42 69 / 10%), inset 0 0 0 1px rgb(255 255 255 / 50%); color: var(--wb-button); font-size: 20px; }
.wb-hero-count { display: flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; }
.wb-hero-count strong { color: var(--wb-hero-ink); font-size: 64px; font-weight: 700; letter-spacing: -2.4px; line-height: .84; }
.wb-hero-unit { color: var(--wb-hero-subtle); font-size: 15px; font-weight: 500; letter-spacing: -.01em; }

.wb-plan { position: relative; display: flex; height: 172px; flex-direction: column; justify-content: space-between; overflow: hidden; padding: 16px 20px; border: 1px solid var(--wb-plan-edge); border-radius: 24px; background: var(--wb-plan-bg); box-shadow: var(--wb-plan-shadow); transition: transform .32s var(--ease-spring), border-color .2s ease, box-shadow .32s var(--ease-spring); -webkit-backdrop-filter: blur(24px) saturate(160%); backdrop-filter: blur(24px) saturate(160%); }
.wb-plan::before { position: absolute; z-index: 0; inset: 0; border-radius: inherit; background: var(--wb-plan-sheen); content: ""; pointer-events: none; }
.wb-plan-head, .wb-plan-body { position: relative; z-index: 2; }
.wb-plan-head { display: flex; min-height: 44px; align-items: center; justify-content: space-between; gap: 12px; }
.wb-plan-title { display: inline-flex; min-height: 44px; align-items: center; gap: 4px; color: var(--wb-ink); font-size: 17px; font-weight: 600; letter-spacing: -.02em; text-decoration: none; }
.wb-plan-title .el-icon { color: var(--wb-faint); font-size: 16px; }
.wb-create { display: inline-flex; height: 44px; flex: none; align-items: center; gap: 5px; padding: 0 18px 0 14px; border: 0; border-radius: 22px; background: var(--wb-button); box-shadow: 0 1px 2px rgb(0 0 0 / 12%); color: #fff; font-size: 15px; font-weight: 600; letter-spacing: -.01em; text-decoration: none; white-space: nowrap; transition: background-color .2s ease, transform .2s ease, box-shadow .2s ease; }
.wb-create .el-icon { font-size: 16px; }
.wb-create:active { transform: scale(.97); }
.wb-plan-body { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; }
.wb-plan-count { display: flex; align-items: baseline; gap: 6px; padding-bottom: 2px; font-variant-numeric: tabular-nums; }
.wb-plan-count strong { color: var(--wb-ink); font-size: 50px; font-weight: 700; letter-spacing: -1.8px; line-height: .84; }
.wb-plan-unit { color: var(--wb-muted); font-size: 15px; font-weight: 500; letter-spacing: -.01em; }
.wb-plan-art { position: relative; width: 112px; height: 88px; flex: none; margin: 0 -1px -1px 0; }
.wb-plan-art::before { position: absolute; right: 6px; bottom: 2px; width: 88px; height: 28px; border-radius: 50%; background: radial-gradient(ellipse, rgb(63 121 167 / 16%) 0%, rgb(63 121 167 / 0%) 72%); content: ""; filter: blur(8px); }
.wb-plan-sheet { position: absolute; right: 8px; bottom: 3px; z-index: 1; display: block; width: 72px; height: 86px; overflow: hidden; padding: 11px 10px; border: 1px solid var(--wb-sheet-edge); border-radius: 12px; background: var(--wb-sheet-bg); box-shadow: 0 10px 24px rgb(60 90 120 / 12%), inset 0 1px 0 rgb(255 255 255 / 90%); transform: rotate(-5deg); transition: transform .32s var(--ease-spring); }
.wb-plan-sheet::before { display: block; width: 22px; height: 6px; margin-bottom: 11px; border-radius: 3px; background: var(--wb-button); content: ""; opacity: .9; }
.wb-plan-sheet::after { display: block; width: 100%; height: 39px; border-radius: 2px; background: repeating-linear-gradient(to bottom, var(--wb-sheet-rule) 0 3px, transparent 3px 9px); content: ""; }
@media (hover: hover) {
  .wb-hero:hover { transform: translateY(-3px); box-shadow: var(--wb-hero-shadow-hover); }
  .wb-plan:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--wb-line) 60%, transparent); box-shadow: var(--wb-plan-shadow-hover); }
  .wb-plan:hover .wb-plan-sheet { transform: rotate(-7deg) translateY(-2px); }
  .wb-create:hover { background: var(--wb-button-hover); box-shadow: 0 2px 6px rgb(0 0 0 / 14%); }
  .wb-more-row:hover { background: color-mix(in srgb, var(--wb-ink) 4%, transparent); }
  .wb-all:hover { opacity: .72; }
}

.wb-more { margin-top: 28px; }
.wb-more-head { display: flex; min-height: 44px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 4px; }
.wb-more-head h2 { margin: 0; color: var(--wb-muted); font-size: 13px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.wb-all { display: inline-flex; min-height: 44px; align-items: center; gap: 2px; padding: 0 4px; margin-right: -4px; border: 0; background: transparent; color: var(--wb-accent); font-size: 15px; font-weight: 500; letter-spacing: -.01em; cursor: pointer; transition: opacity .16s ease; }
.wb-all .el-icon { font-size: 16px; }
.wb-more-list { display: block; margin-top: 0; overflow: hidden; border: 1px solid var(--wb-line); border-radius: 20px; background: var(--wb-surface); box-shadow: var(--wb-group-shadow); -webkit-backdrop-filter: blur(24px) saturate(160%); backdrop-filter: blur(24px) saturate(160%); }
.wb-more-row { position: relative; display: flex; min-height: 52px; align-items: center; gap: 12px; padding: 0 16px; color: var(--wb-ink); text-decoration: none; transition: background-color .16s ease; }
.wb-more-row + .wb-more-row::before { position: absolute; top: 0; right: 0; left: 50px; height: 1px; background: var(--wb-line); content: ""; }
.wb-more-row-detail { min-height: 64px; }
.wb-row-copy { display: flex; flex: 1 1 auto; min-width: 0; flex-direction: column; gap: 2px; }
.wb-row-copy .wb-row-label { flex: none; }
.wb-row-copy .wb-row-meta { margin-left: 0; }
.wb-row-icon { position: relative; display: grid; width: 22px; height: 22px; flex: none; place-items: center; color: var(--wb-accent); font-size: 20px; }
.wb-row-label { flex: 1 1 auto; min-width: 0; overflow: hidden; color: var(--wb-ink); font-size: 17px; font-weight: 400; letter-spacing: -.01em; text-overflow: ellipsis; white-space: nowrap; }
.wb-unread-dot { position: absolute; top: -2px; right: -2px; width: 7px; height: 7px; border-radius: 50%; background: var(--wb-red); box-shadow: 0 0 0 2px var(--wb-surface-strong); }
.wb-row-meta { display: inline-flex; flex: none; align-items: baseline; gap: 4px; margin-left: auto; color: var(--wb-muted); font-size: 15px; font-weight: 400; white-space: nowrap; }
.wb-row-meta b { color: var(--wb-ink-soft); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.wb-row-stats { gap: 5px; }
.wb-row-dot { color: var(--wb-faint); }
.wb-row-arrow { display: grid; width: 16px; height: 16px; flex: none; place-items: center; color: var(--wb-faint); font-size: 15px; }

.wb-skeleton { position: relative; display: inline-block; overflow: hidden; border-radius: 999px; background: var(--wb-skeleton); vertical-align: middle; }
.wb-skeleton::after { position: absolute; inset: 0; background: linear-gradient(90deg, transparent, var(--wb-skeleton-bright), transparent); content: ""; transform: translateX(-100%); animation: wb-shimmer 1.4s ease-in-out infinite; }
.wb-skeleton-hero { width: 96px; height: 54px; background: color-mix(in srgb, var(--wb-hero-ink) 14%, transparent); }
.wb-skeleton-hero::after { background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--wb-hero-ink) 24%, transparent), transparent); }
.wb-skeleton-plan { width: 52px; height: 42px; }
.wb-skeleton-inline { width: 20px; height: 11px; margin: 0 2px; }
@keyframes wb-shimmer { 100% { transform: translateX(100%); } }

@media (max-width: 768px) {
  .workbench-page { height: 100vh; height: 100dvh; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .wb-topbar { position: sticky; top: 0; z-index: 30; display: flex; flex: 0 0 auto; min-height: 44px; align-items: center; justify-content: space-between; padding: env(safe-area-inset-top) max(20px, calc((100vw - 430px) / 2 + 20px)) 0; background: color-mix(in srgb, var(--wb-page) 80%, transparent); -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%); }
  .wb-fit { position: relative; display: flex; flex: 1 1 auto; min-height: 0; align-items: flex-start; justify-content: center; overflow: hidden; }
  .wb-brand { display: inline-flex; min-height: 44px; align-items: center; gap: 10px; color: var(--wb-ink); text-decoration: none; }
  .wb-brand :deep(.brand-mark) { width: 32px; height: 32px; border-radius: 10px; box-shadow: 0 4px 12px rgb(0 0 0 / 10%); }
  .wb-brand strong { font-size: 17px; font-weight: 600; letter-spacing: -.02em; }
  .wb-search { display: grid; width: 44px; height: 44px; margin-right: -12px; place-items: center; border-radius: 50%; color: var(--wb-ink); font-size: 22px; text-decoration: none; transition: background-color .16s ease; }
  .wb-search:active { background: var(--wb-line); }
  .wb-main { width: 430px; max-width: none; min-height: 0; flex: 0 0 auto; margin: 0; padding: 8px 20px 0; transform: scale(var(--wb-content-scale, 1)); transform-origin: top center; will-change: transform; }
  .wb-greeting { margin-bottom: 14px; }
  .wb-greeting h1 { font-size: 34px; line-height: 1.08; }
  .wb-date { font-size: 15px; }
  .wb-primary { gap: 12px; }
  .wb-more { margin-top: 24px; }
  .wb-all { display: inline-flex; }
  .wb-topbar .wb-search:focus-visible { outline-offset: 2px; }
}

@media (min-width: 769px) {
  .workbench-page { padding-left: 226px; }
  .wb-main { width: min(760px, calc(100vw - 310px)); padding: 56px 0 88px; }
  .wb-greeting { margin-bottom: 20px; }
  .wb-all { display: none; }
}

@media (min-width: 1024px) {
  .wb-primary { grid-template-columns: minmax(0, 1.16fr) minmax(280px, .84fr); align-items: stretch; }
  .wb-plan { height: auto; min-height: 224px; }
}

@media (prefers-reduced-transparency: reduce) {
  .wb-topbar { background: var(--wb-page); -webkit-backdrop-filter: none; backdrop-filter: none; }
  .wb-notice, .wb-plan, .wb-more-list { background: var(--wb-surface-strong); -webkit-backdrop-filter: none; backdrop-filter: none; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-skeleton::after { animation: none; }
  .wb-hero, .wb-plan { transition: none; }
}
</style>
