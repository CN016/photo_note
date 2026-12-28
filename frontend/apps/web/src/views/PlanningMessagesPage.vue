<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ArrowLeft, ArrowRight, ChatDotRound } from '@element-plus/icons-vue'
import ContentZoom from '../components/ContentZoom.vue'
import { api } from '../api/client'
import type { NoticeMessage } from '../api/types'
import { useAuthStore } from '../stores/auth'
import { useAppShellStore } from '../stores/appShell'
import { loadPlanningMessages } from '../planningMessages'

const { t: translate, te, locale } = useI18n()
const router = useRouter()
const auth = useAuthStore()
const appShell = useAppShellStore()

/** 页面文案默认落在 planningMessages 命名空间；复用消息中心的事件标题与正文时显式读取 messages。 */
function t(key: string, parameters?: Record<string, string | number>): string {
  const scoped = key.startsWith('messages.') || key.startsWith('common.') ? key : `planningMessages.${key}`
  return translate(scoped, parameters ?? {})
}

const items = ref<NoticeMessage[]>([])
const truncated = ref(false)
const loading = ref(true)
const error = ref(false)
const filter = ref<'all' | 'unread'>('all')
const busy = ref(false)

const unreadCount = computed(() => items.value.filter(item => !item.read_at).length)
const visible = computed(() => filter.value === 'unread' ? items.value.filter(item => !item.read_at) : items.value)

/** 读取现有站内通知并按交付/策划事件筛选；结尾款、加片等尚无后端事件，不会在这里伪造。 */
async function load(): Promise<void> {
  loading.value = true
  error.value = false
  try {
    const result = await loadPlanningMessages()
    items.value = result.items
    truncated.value = result.truncated
  } catch {
    error.value = true
  } finally {
    loading.value = false
  }
}

onMounted(() => { void load() })

/** 复用消息中心的交付事件文案键（delivery.selection_submitted → delivery_selection_submitted）。 */
function messageTitle(item: NoticeMessage): string {
  const suffix = item.event_type.startsWith('delivery.') ? item.event_type.slice('delivery.'.length) : ''
  const key = `messages.delivery_${suffix}`
  return suffix && te(key) ? t(key) : t('messages.title')
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' })
}

/** 把单条策划消息标为已读；成功后同步共享未读角标，失败保留未读状态并提示重试。 */
async function markRead(item: NoticeMessage): Promise<boolean> {
  if (item.read_at) return true
  try {
    await api.markNotificationRead(item.business_id)
    item.read_at = new Date().toISOString()
    appShell.decrementUnreadCount(auth.user?.business_id ?? '')
    return true
  } catch {
    ElMessage.error(t('markReadFailed'))
    return false
  }
}

/** 点击消息：先标为已读，再进入对应的选片项目；没有关联项目时只更新已读状态。 */
async function openItem(item: NoticeMessage): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    if (!await markRead(item)) return
    if (item.resource_business_id) await router.push(`/delivery/tasks/${encodeURIComponent(item.resource_business_id)}`)
  } finally {
    busy.value = false
  }
}

/** 只标记当前列表里的策划消息，避免误把灵感/反馈等其它通知一起清为已读。 */
async function markAllRead(): Promise<void> {
  const unread = items.value.filter(item => !item.read_at)
  if (!unread.length || busy.value) return
  busy.value = true
  try {
    const results = await Promise.allSettled(unread.map(item => api.markNotificationRead(item.business_id)))
    let failed = 0
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        const item = unread[index]
        if (item) {
          item.read_at = new Date().toISOString()
          appShell.decrementUnreadCount(auth.user?.business_id ?? '')
        }
      } else {
        failed += 1
      }
    })
    if (failed) ElMessage.error(t('markReadFailed'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="workspace-page planning-messages-page">
    <ContentZoom>
      <main id="main-content" class="messages-main planning-messages-main">
        <header class="messages-heading planning-messages-heading">
          <div>
            <RouterLink class="planning-back" to="/profile"><el-icon aria-hidden="true"><ArrowLeft /></el-icon>{{ t('back') }}</RouterLink>
            <h1>{{ t('title') }}</h1>
            <p>{{ t('subtitle') }}</p>
          </div>
          <span v-if="unreadCount" class="messages-unread-total">{{ t('unreadLabel', { count: unreadCount }) }}</span>
        </header>

        <div class="planning-toolbar">
          <div class="planning-filter" role="group" :aria-label="t('filterLabel')">
            <button type="button" :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" @click="filter = 'all'">{{ t('all') }}</button>
            <button type="button" :class="{ active: filter === 'unread' }" :aria-pressed="filter === 'unread'" @click="filter = 'unread'">
              {{ t('unread') }}<span v-if="unreadCount" class="planning-filter-count">{{ unreadCount }}</span>
            </button>
          </div>
          <button v-if="unreadCount" type="button" class="planning-mark-all" :disabled="busy" @click="markAllRead">{{ t('markAllRead') }}</button>
        </div>

        <p v-if="truncated" class="planning-truncated">{{ t('truncated', { count: items.length }) }}</p>

        <div v-if="loading" class="planning-state" role="status">{{ t('loading') }}</div>
        <div v-else-if="error" class="planning-state is-error" role="alert">
          <p>{{ t('loadFailed') }}</p>
          <el-button @click="load">{{ t('retry') }}</el-button>
        </div>
        <div v-else-if="!visible.length" class="planning-empty">
          <div class="planning-empty-art" aria-hidden="true"><el-icon><ChatDotRound /></el-icon></div>
          <h2>{{ filter === 'unread' ? t('emptyUnread') : t('empty') }}</h2>
          <p>{{ t('emptyHint') }}</p>
        </div>
        <div v-else class="planning-list">
          <article v-for="item in visible" :key="item.business_id" class="planning-card" :class="{ 'is-unread': !item.read_at }">
            <button type="button" class="planning-card-button" :disabled="busy" @click="openItem(item)">
              <span class="planning-card-marker" aria-hidden="true" />
              <span class="planning-card-content">
                <span class="planning-card-head">
                  <strong>{{ messageTitle(item) }}</strong>
                  <span class="planning-card-state">{{ item.read_at ? t('readState') : t('unreadState') }}</span>
                </span>
                <span class="planning-card-body">{{ t('messages.deliveryBody') }}</span>
                <time class="planning-card-time" :datetime="item.created_at">{{ formatDate(item.created_at) }}</time>
              </span>
              <el-icon class="planning-card-arrow" aria-hidden="true"><ArrowRight /></el-icon>
            </button>
          </article>
        </div>
      </main>
    </ContentZoom>
  </div>
</template>

<style scoped>
.planning-messages-main { max-width: 880px; }
.planning-messages-heading { margin-bottom: 18px; }
.planning-back {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 4px;
  margin-bottom: 2px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
}
.planning-back:hover { color: var(--accent-hover, var(--accent)); text-decoration: underline; }
.planning-back:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 6px; }
.planning-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.planning-filter { display: inline-flex; gap: 4px; padding: 3px; border-radius: 14px; background: var(--surface-muted); }
.planning-filter button {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  border: 0;
  border-radius: 11px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.planning-filter button.active { background: var(--surface); color: var(--ink); box-shadow: 0 1px 4px rgb(30 30 60 / 10%); font-weight: 600; }
.planning-filter button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.planning-filter-count {
  display: inline-grid;
  min-width: 18px;
  height: 18px;
  place-items: center;
  padding: 0 5px;
  border-radius: 99px;
  background: var(--accent);
  color: var(--on-accent, #fff);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.planning-mark-all {
  min-height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.planning-mark-all:hover:not(:disabled) { background: var(--accent-soft); }
.planning-mark-all:disabled { cursor: default; opacity: .6; }
.planning-mark-all:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.planning-truncated { margin: 0 0 12px; color: var(--muted); font-size: 12px; }
.planning-state {
  display: grid;
  min-height: 180px;
  place-items: center;
  align-content: center;
  gap: 10px;
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
  color: var(--muted);
  font-size: 13px;
  text-align: center;
}
.planning-state.is-error p { margin: 0; }
.planning-empty {
  display: flex;
  min-height: 300px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
  text-align: center;
}
.planning-empty-art { display: grid; width: 58px; height: 58px; place-items: center; margin-bottom: 4px; border-radius: 18px; background: var(--accent-soft); color: var(--accent); font-size: 28px; }
.planning-empty h2 { margin: 0; color: var(--ink); font-size: 17px; font-weight: 650; }
.planning-empty p { max-width: 320px; margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.planning-list { display: grid; gap: 10px; }
.planning-card {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--surface);
  box-shadow: var(--soft-shadow);
}
.planning-card.is-unread { border-color: color-mix(in srgb, var(--accent) 28%, var(--line)); }
.planning-card-button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 16px 14px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.planning-card-button:hover { background: var(--surface-soft); }
.planning-card-button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
.planning-card-button:disabled { cursor: default; opacity: .72; }
.planning-card-marker { width: 8px; height: 8px; flex: 0 0 8px; align-self: flex-start; margin-top: 7px; border-radius: 50%; background: transparent; }
.planning-card.is-unread .planning-card-marker { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.planning-card-content { display: grid; min-width: 0; flex: 1; gap: 4px; }
.planning-card-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 10px; }
.planning-card-head strong { color: var(--ink); font-size: 14px; font-weight: 650; line-height: 1.35; }
.planning-card-state { color: var(--muted); font-size: 11px; }
.planning-card.is-unread .planning-card-state { color: var(--accent); font-weight: 600; }
.planning-card-body { color: var(--ink-soft); font-size: 12px; line-height: 1.55; }
.planning-card-time { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.planning-card-arrow { flex: 0 0 auto; color: var(--muted); font-size: 15px; }
@media (max-width: 768px) {
  .planning-messages-main { padding-bottom: calc(112px + env(safe-area-inset-bottom)); }
  .planning-card-button { padding: 14px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .planning-card-button { transition: none; }
}
</style>
