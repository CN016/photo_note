<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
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
onBeforeUnmount(() => { version += 1 })
</script>

<template>
  <div class="workbench-page">
    <header class="wb-topbar">
      <RouterLink class="wb-brand" to="/workbench">
        <BrandMark size="small" />
        <strong>{{ t('common.brand') }}</strong>
      </RouterLink>
      <RouterLink class="wb-search" to="/inspirations" :aria-label="t('workbench.searchInspirations')" :title="t('workbench.searchInspirations')">
        <el-icon aria-hidden="true"><Search /></el-icon>
      </RouterLink>
    </header>

    <ContentZoom>
      <main id="main-content" class="wb-main" :aria-busy="loading">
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
            <RouterLink class="wb-more-row" to="/schedule">
              <span class="wb-row-icon"><el-icon aria-hidden="true"><Calendar /></el-icon></span>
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
              <span class="wb-row-arrow" aria-hidden="true"><el-icon><ArrowRight /></el-icon></span>
            </RouterLink>
          </nav>
        </section>
      </main>
    </ContentZoom>
  </div>
</template>

<style scoped>
.workbench-page { position: relative; isolation: isolate; min-height: 100svh; overflow-x: clip; background: var(--wb-page-bg); color: var(--wb-ink); }
.wb-topbar { display: none; }
.wb-main { width: min(calc(100vw - 310px), 760px); min-height: 100svh; margin: 0 auto; padding: 56px 0 88px; }
.wb-greeting { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.wb-greeting h1 { margin: 0; color: var(--wb-ink); font-family: var(--font-ui); font-size: clamp(30px, 3.2vw, 40px); line-height: 1.15; font-weight: 700; letter-spacing: -.04em; }
.wb-date { flex: 0 0 auto; margin-bottom: 4px; color: var(--wb-muted); font-size: 12px; font-weight: 500; letter-spacing: .01em; white-space: nowrap; }
.wb-notice { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; padding: 10px 14px; border: 1px solid var(--wb-line); border-radius: 16px; background: var(--wb-surface); color: var(--wb-ink-soft); font-size: 12px; }
.wb-notice button { flex: none; padding: 4px 2px; border: 0; background: transparent; color: var(--wb-accent); font-size: 12px; font-weight: 600; cursor: pointer; }
.wb-notice button:disabled { opacity: .45; }
.wb-primary { display: grid; gap: 16px; }

.wb-hero { position: relative; display: block; height: 224px; overflow: hidden; isolation: isolate; border-radius: 36px; background: linear-gradient(128deg, #2e8cff 0%, #3ca4ff 55%, #55b7ff 100%); box-shadow: var(--wb-hero-shadow); color: #fff; text-decoration: none; transition: transform .28s var(--ease-spring), box-shadow .28s var(--ease-spring); }
.wb-hero::after { position: absolute; z-index: 3; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 30%); content: ""; pointer-events: none; }
.wb-hero:active { transform: translateY(-1px) scale(.995); }
.wb-hero-art { position: absolute; z-index: 0; inset: 0; background: radial-gradient(circle at 72% 32%, #fff 0 2.7%, rgb(238 250 255 / 96%) 3.4% 5.7%, rgb(208 240 255 / 46%) 6.6% 12%, rgb(208 240 255 / 0%) 13%), radial-gradient(ellipse 20% 28% at 72% 70%, rgb(190 232 255 / 23%) 0%, rgb(190 232 255 / 0%) 70%), linear-gradient(180deg, #6fb8ff 0%, #87c9ff 22%, #aee2ff 42%, #d9f4ff 55%, #96c5ff 57%, #6b97e6 76%, #4a74cc 100%); }
.wb-hero-art::before { position: absolute; top: 56%; right: 0; left: 12%; height: 1px; background: linear-gradient(90deg, rgb(255 255 255 / 0%), rgb(255 255 255 / 46%) 42%, rgb(255 255 255 / 0%)); content: ""; }
.wb-hero-art::after { position: absolute; inset: 0; background-image: var(--glass-noise); background-size: 256px 256px; mix-blend-mode: soft-light; opacity: .30; content: ""; }
.wb-hero-content { position: relative; z-index: 2; display: flex; height: 100%; flex-direction: column; justify-content: space-between; padding: 20px 22px 18px; }
.wb-hero-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.wb-hero-label { color: #fff; font-size: 16px; font-weight: 600; letter-spacing: .1px; text-shadow: 0 1px 2px rgb(2 36 91 / 22%); }
.wb-hero-arrow { display: grid; width: 36px; height: 36px; flex: none; place-items: center; border-radius: 50%; background: rgb(255 255 255 / 95%); box-shadow: 0 10px 22px rgb(2 28 80 / 20%), 0 0 0 4px rgb(255 255 255 / 12%); color: #2e8fff; font-size: 18px; }
.wb-hero-count { display: flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; }
.wb-hero-count strong { color: #fff; font-size: 64px; font-weight: 700; letter-spacing: -2.4px; line-height: .82; text-shadow: 0 1px 2px rgb(2 36 91 / 14%); }
.wb-hero-unit { color: rgb(255 255 255 / 86%); font-size: 13px; font-weight: 500; letter-spacing: .1px; }

.wb-plan { position: relative; display: flex; height: 158px; flex-direction: column; justify-content: space-between; overflow: hidden; padding: 16px 20px 14px; border: 1px solid var(--wb-plan-edge); border-radius: 30px; background: var(--wb-plan-bg); box-shadow: var(--wb-plan-shadow); transition: transform .28s var(--ease-spring), border-color .28s ease, box-shadow .28s var(--ease-spring); -webkit-backdrop-filter: blur(26px) saturate(150%); backdrop-filter: blur(26px) saturate(150%); }
.wb-plan::before { position: absolute; z-index: 0; inset: 0; border-radius: inherit; background: var(--wb-plan-sheen); content: ""; pointer-events: none; }
.wb-plan-head, .wb-plan-body { position: relative; z-index: 2; }
.wb-plan-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.wb-plan-title { display: inline-flex; align-items: center; gap: 4px; color: var(--wb-ink); font-size: 16px; font-weight: 600; letter-spacing: .1px; text-decoration: none; }
.wb-plan-title .el-icon { color: var(--wb-faint); font-size: 14px; }
.wb-create { display: inline-flex; height: 34px; flex: none; align-items: center; gap: 4px; padding: 0 13px 0 10px; border: 1px solid rgb(255 255 255 / 28%); border-radius: 17px; background: linear-gradient(145deg, rgb(255 255 255 / 28%) 0%, rgb(255 255 255 / 0%) 38%), linear-gradient(130deg, #7ac9ff 0%, #2e8fff 47%, #1f78e0 100%); box-shadow: 0 10px 20px rgb(47 120 200 / 24%), inset 0 1px 0 rgb(255 255 255 / 46%); color: #fff; font-size: 11.5px; font-weight: 600; letter-spacing: .1px; text-decoration: none; white-space: nowrap; transition: transform .2s ease, box-shadow .2s ease; }
.wb-create .el-icon { font-size: 14px; }
.wb-create:active { transform: scale(.97); }
.wb-plan-body { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; }
.wb-plan-count { display: flex; align-items: baseline; gap: 5px; padding-bottom: 2px; font-variant-numeric: tabular-nums; }
.wb-plan-count strong { color: var(--wb-ink); font-size: 50px; font-weight: 700; letter-spacing: -1.8px; line-height: .84; }
.wb-plan-unit { color: var(--wb-muted); font-size: 12px; font-weight: 500; }
.wb-plan-art { position: relative; width: 108px; height: 88px; flex: none; margin: 0 -1px -1px 0; }
.wb-plan-art::before { position: absolute; right: 4px; bottom: 2px; width: 86px; height: 28px; border-radius: 50%; background: radial-gradient(ellipse, rgb(68 147 231 / 18%) 0%, rgb(68 147 231 / 0%) 72%); content: ""; filter: blur(8px); }
.wb-plan-sheet { position: absolute; right: 8px; bottom: 3px; z-index: 1; display: block; width: 72px; height: 86px; overflow: hidden; padding: 11px 10px; border: 1px solid var(--wb-sheet-edge); border-radius: 13px; background: var(--wb-sheet-bg); box-shadow: 0 14px 24px rgb(37 112 178 / 14%), inset 0 1px 0 #fff; transform: rotate(-5deg); transition: transform .28s var(--ease-spring); }
.wb-plan-sheet::before { display: block; width: 22px; height: 6px; margin-bottom: 11px; border-radius: 3px; background: var(--wb-accent); content: ""; opacity: .88; }
.wb-plan-sheet::after { display: block; width: 100%; height: 39px; border-radius: 2px; background: repeating-linear-gradient(to bottom, var(--wb-sheet-rule) 0 3px, transparent 3px 9px); content: ""; }
@media (hover: hover) {
  .wb-hero:hover { transform: translateY(-4px); box-shadow: var(--wb-hero-shadow-hover); }
  .wb-plan:hover { transform: translateY(-4px); border-color: var(--wb-sheet-edge); box-shadow: var(--wb-plan-shadow-hover); }
  .wb-plan:hover .wb-plan-sheet { transform: rotate(-7deg) translateY(-3px); }
  .wb-create:hover { transform: translateY(-2px); box-shadow: 0 14px 26px rgb(47 120 200 / 30%), inset 0 1px 0 rgb(255 255 255 / 52%); }
  .wb-more-row:hover { color: var(--wb-accent); }
}

.wb-more { margin-top: 26px; }
.wb-more-head { display: flex; min-height: 24px; align-items: center; justify-content: space-between; gap: 12px; }
.wb-more-head h2 { margin: 0; color: var(--wb-muted); font-size: 14px; font-weight: 600; letter-spacing: -.02px; }
.wb-all { display: inline-flex; align-items: center; gap: 2px; padding: 0; border: 0; background: transparent; color: var(--wb-faint); font-size: 11.5px; font-weight: 500; cursor: pointer; }
.wb-all .el-icon { font-size: 14px; }
.wb-all:hover { color: var(--wb-accent); }
.wb-more-list { display: block; margin-top: 4px; padding: 0 2px; }
.wb-more-row { display: flex; min-height: 52px; align-items: center; gap: 11px; border-bottom: 1px solid var(--wb-line); color: var(--wb-ink); text-decoration: none; transition: color .16s ease; }
.wb-more-row:last-child { border-bottom: 0; }
.wb-row-icon { position: relative; display: grid; width: 20px; height: 20px; flex: none; place-items: center; color: var(--wb-accent); font-size: 18px; }
.wb-row-label { overflow: hidden; color: var(--wb-ink-soft); font-size: 13px; font-weight: 500; letter-spacing: .05px; text-overflow: ellipsis; white-space: nowrap; }
.wb-unread-dot { position: absolute; top: -2px; right: -2px; width: 7px; height: 7px; border-radius: 50%; background: var(--wb-red); box-shadow: 0 0 0 2px var(--wb-page); }
.wb-row-meta { display: inline-flex; flex: none; align-items: baseline; gap: 4px; margin-left: auto; color: var(--wb-muted); font-size: 11.5px; font-weight: 500; white-space: nowrap; }
.wb-row-meta b { color: var(--wb-ink-soft); font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums; }
.wb-row-stats { gap: 5px; }
.wb-row-dot { color: var(--wb-faint); }
.wb-row-arrow { display: grid; width: 16px; height: 16px; flex: none; place-items: center; color: var(--wb-faint); font-size: 14px; }

.wb-skeleton { position: relative; display: inline-block; overflow: hidden; border-radius: 999px; background: var(--wb-skeleton); vertical-align: middle; }
.wb-skeleton::after { position: absolute; inset: 0; background: linear-gradient(90deg, transparent, var(--wb-skeleton-bright), transparent); content: ""; transform: translateX(-100%); animation: wb-shimmer 1.4s ease-in-out infinite; }
.wb-skeleton-hero { width: 96px; height: 54px; background: rgb(255 255 255 / 20%); }
.wb-skeleton-hero::after { background: linear-gradient(90deg, transparent, rgb(255 255 255 / 32%), transparent); }
.wb-skeleton-plan { width: 52px; height: 42px; }
.wb-skeleton-inline { width: 20px; height: 11px; margin: 0 2px; }
@keyframes wb-shimmer { 100% { transform: translateX(100%); } }

@media (max-width: 768px) {
  .wb-topbar { display: flex; min-height: 44px; align-items: center; justify-content: space-between; padding: calc(env(safe-area-inset-top) + 4px) max(20px, calc((100vw - 430px) / 2 + 20px)) 0; }
  .wb-brand { display: inline-flex; align-items: center; gap: 10px; color: var(--wb-ink); text-decoration: none; }
  .wb-brand :deep(.brand-mark) { width: 32px; height: 32px; border-radius: 10px; box-shadow: 0 7px 16px rgb(5 30 60 / 15%); }
  .wb-brand strong { font-size: 16px; font-weight: 700; letter-spacing: .12px; }
  .wb-search { display: grid; width: 36px; height: 36px; margin-right: -8px; place-items: center; border-radius: 50%; color: var(--wb-ink); font-size: 20px; text-decoration: none; }
  .wb-search:active { background: var(--wb-line); }
  .wb-main { width: min(100%, 430px); min-height: 0; margin: 0 auto; padding: 6px 20px calc(118px + env(safe-area-inset-bottom)); }
  .wb-greeting { height: 44px; margin-bottom: 14px; }
  .wb-greeting h1 { font-size: 27px; line-height: 34px; }
  .wb-date { margin-bottom: 5px; font-size: 11.5px; }
  .wb-primary { gap: 12px; }
  .wb-more { margin-top: 26px; }
  .wb-all { display: inline-flex; }
  .wb-topbar .wb-search:focus-visible { outline-offset: 2px; }
  .wb-more-row { min-height: 52px; }
}

@media (min-width: 769px) {
  .workbench-page { padding-left: 226px; }
  .wb-main { width: min(760px, calc(100vw - 310px)); padding: 56px 0 88px; }
  .wb-greeting { margin-bottom: 18px; }
  .wb-all { display: none; }
  .wb-plan-title:hover, .wb-row-icon:hover { color: var(--wb-accent); }
  .wb-plan-title:hover .el-icon { color: var(--wb-accent); }
  .wb-all .el-icon { display: none; }
}

@media (min-width: 1024px) {
  .wb-primary { grid-template-columns: minmax(0, 1.16fr) minmax(280px, .84fr); align-items: stretch; }
  .wb-plan { height: auto; min-height: 224px; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-skeleton::after { animation: none; }
}
</style>
