<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ArrowLeft, Picture } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { ProjectRecord } from '../api/types'
import ScriptCard from '../components/ScriptCard.vue'
import ScriptPhotoGrid from '../components/ScriptPhotoGrid.vue'
import ScriptPhotoLightbox from '../components/ScriptPhotoLightbox.vue'
import HeartBurst from '../components/HeartBurst.vue'
import { loadProjectScriptImages, type ProjectScriptImage } from '../scripts/projectScriptData'
import { shootingTimeLabel } from '../projects/workflowPresentation'

const { t, locale } = useI18n({ useScope: 'global' })
const route = useRoute()
const router = useRouter()
const projectId = computed(() => {
  const value = route.query.project
  return typeof value === 'string' ? value.trim() : ''
})
const pageSize = 20
const project = ref<ProjectRecord | null>(null)
const items = ref<ProjectScriptImage[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const requestVersion = ref(0)
const photoLayout = ref<1 | 2 | 4>(1)
const completionBusyIndex = ref<number | null>(null)
const previewIndex = ref<number | null>(null)
const heartVisible = ref(false)
let heartTimer: number | undefined
const layoutOptions = [
  { value: 1 as const, label: 'scripts.layoutOne' },
  { value: 2 as const, label: 'scripts.layoutTwo' },
  { value: 4 as const, label: 'scripts.layoutFour' },
]
const previewItem = computed(() => previewIndex.value === null ? null : items.value[previewIndex.value] ?? null)
const previewNumber = computed(() => (previewIndex.value ?? 0) + 1)

const sourceLabel = computed(() => projectId.value ? t('scripts.sourceProject') : t('scripts.sourceInspiration'))
const projectMeta = computed(() => {
  if (!project.value) return ''
  return [
    shootingTimeLabel(project.value.shooting, locale.value),
    project.value.shooting.location.trim(),
    project.value.shooting.person.trim(),
  ].filter(Boolean).join(' · ')
})
const hasMore = computed(() => !projectId.value && items.value.length < total.value)

/** 灵感库脚本来自现有列表顺序；编号随已加载图片连续递增。 */
async function loadInspirationPage(nextPage: number, version: number): Promise<void> {
  const result = await api.inspirations(nextPage, pageSize, { sort: 'created_desc' })
  if (version !== requestVersion.value) return
  const records = result.items.map(record => ({ record, fileName: record.file_name, nodePath: [] as number[], shotCompleted: false }))
  items.value = nextPage === 1 ? records : [...items.value, ...records]
  total.value = result.total
  page.value = result.page
}

/** 策划脚本预览按正文图片节点顺序准备照片；完成标记与节点路径一起保留。 */
async function loadProjectImages(version: number): Promise<void> {
  const record = await api.project(projectId.value)
  if (version !== requestVersion.value) return
  project.value = record
  const pictures = await loadProjectScriptImages(record.document, t('scripts.image'))
  if (version !== requestVersion.value) return
  items.value = pictures
  total.value = pictures.length
  page.value = 1
}

/** 切换灵感库/项目上下文、返回重试时都使用独立请求版本，防止迟到响应写入旧页面。 */
async function reload(): Promise<void> {
  const version = ++requestVersion.value
  loading.value = true
  loadingMore.value = false
  error.value = ''
  project.value = null
  items.value = []
  total.value = 0
  page.value = 1
  photoLayout.value = 1
  previewIndex.value = null
  completionBusyIndex.value = null
  heartVisible.value = false
  if (heartTimer) {
    window.clearTimeout(heartTimer)
    heartTimer = undefined
  }
  try {
    if (projectId.value) await loadProjectImages(version)
    else await loadInspirationPage(1, version)
  } catch {
    if (version === requestVersion.value) error.value = t('scripts.loadError')
  } finally {
    if (version === requestVersion.value) loading.value = false
  }
}

async function loadMore(): Promise<void> {
  if (loading.value || loadingMore.value || !hasMore.value) return
  const version = requestVersion.value
  loadingMore.value = true
  try { await loadInspirationPage(page.value + 1, version) }
  catch { if (version === requestVersion.value) ElMessage.error(t('scripts.loadMoreError')) }
  finally { if (version === requestVersion.value) loadingMore.value = false }
}

/** 弹出一秒多的爱心反馈；重复完成时重置计时，不阻塞下一次双击。 */
function showHeart(): void {
  heartVisible.value = false
  if (heartTimer) window.clearTimeout(heartTimer)
  window.setTimeout(() => { heartVisible.value = true }, 0)
  heartTimer = window.setTimeout(() => { heartVisible.value = false; heartTimer = undefined }, 1500)
}

/** 项目手动全部完成时全部照片显示已完成；否则以逐张实际标记为准。 */
function isPhotoCompleted(item: ProjectScriptImage): boolean {
  return Boolean(project.value?.shot_override || item.shotCompleted)
}

/**
 * 双击脚本预览照片时切换该张完成状态，并以服务端返回的修订号、三态和计数为准。
 * 项目曾手动全部完成时，后端会把覆盖态落为逐张完成并清除覆盖，本地同步这一结果。
 */
async function togglePhotoCompletion(index: number): Promise<void> {
  const item = items.value[index]
  const current = project.value
  if (!item || !current || !projectId.value || completionBusyIndex.value !== null) return
  completionBusyIndex.value = index
  const previousOverride = current.shot_override
  const desired = !(previousOverride || item.shotCompleted)
  try {
    const state = await api.setProjectShotItem(projectId.value, {
      revision: current.revision,
      path: item.nodePath,
      completed: desired,
    })
    if (project.value?.business_id === current.business_id) {
      if (previousOverride && !state.shot_override) {
        for (const photo of items.value) photo.shotCompleted = true
      }
      item.shotCompleted = desired
      project.value = {
        ...current,
        revision: state.revision,
        shot_override: state.shot_override,
        shot_status: state.shot_status,
        shot_done: state.shot_done,
        shot_total: state.shot_total,
      }
      if (desired) showHeart()
    }
  } catch {
    if (project.value?.business_id === current.business_id) {
      ElMessage.error(t('scripts.photoSaveError'))
    }
  } finally {
    completionBusyIndex.value = null
  }
}

/** 回到进入脚本页的页面；直接打开时回退到当前来源的列表页。 */
function goBack(): void {
  const back = window.history.state?.back
  if (typeof back === 'string' && back.startsWith('/') && !back.startsWith('/scripts') && !['/login', '/register', '/maintenance'].includes(back)) {
    router.back()
    return
  }
  openSource()
}

function openSource(): void {
  void router.push(projectId.value
    ? { name: 'project-preview', params: { id: projectId.value } }
    : { name: 'gallery' })
}

watch(projectId, () => { void reload() }, { immediate: true })
onBeforeUnmount(() => {
  requestVersion.value += 1
  if (heartTimer) window.clearTimeout(heartTimer)
})
</script>

<template>
  <main id="main-content" class="script-browser-page">
    <div class="script-browser-shell">
      <header class="script-browser-topbar">
        <button type="button" class="script-browser-back" @click="goBack">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
          <span>{{ t('scripts.back') }}</span>
        </button>
        <h1>{{ t('scripts.title') }}</h1>
        <span aria-hidden="true" />
      </header>

      <section v-if="loading" class="script-browser-state" role="status">
        <span class="loading-dot" aria-hidden="true" />
        <p>{{ t('scripts.loading') }}</p>
      </section>

      <section v-else-if="error" class="script-browser-state" role="alert">
        <p>{{ error }}</p>
        <el-button @click="reload">{{ t('scripts.retry') }}</el-button>
      </section>

      <template v-else>
        <section class="script-browser-context">
          <div class="script-browser-context-copy">
            <p class="script-browser-eyebrow">{{ sourceLabel }}</p>
            <h2 v-if="project">{{ project.title }}</h2>
            <p v-if="projectMeta" class="script-browser-meta">{{ projectMeta }}</p>
          </div>
          <p class="script-browser-count">{{ t('scripts.count', { count: total }) }}</p>
        </section>

        <section v-if="!items.length" class="script-browser-state script-browser-empty">
          <el-icon aria-hidden="true"><Picture /></el-icon>
          <p>{{ projectId ? t('scripts.emptyProject') : t('scripts.emptyInspiration') }}</p>
          <el-button @click="openSource">{{ projectId ? t('scripts.openProject') : t('scripts.openLibrary') }}</el-button>
        </section>

        <template v-else-if="projectId">
          <div class="script-layout-switch" role="group" :aria-label="t('scripts.layoutGroup')">
            <button v-for="option in layoutOptions" :key="option.value" type="button" :aria-pressed="photoLayout === option.value" @click="photoLayout = option.value">{{ t(option.label) }}</button>
          </div>
          <ScriptPhotoGrid
            :items="items"
            :project-id="projectId"
            :layout="photoLayout"
            :override-completed="Boolean(project?.shot_override)"
            @activate="previewIndex = $event"
            @toggle="togglePhotoCompletion"
          />
        </template>

        <section v-else class="script-card-list" :aria-label="t('scripts.listLabel')">
          <ScriptCard
            v-for="(item, index) in items"
            :key="`${item.record?.business_id || item.storekey || 'image'}:${index}`"
            :number="index + 1"
            :record="item.record"
            :file-name="item.fileName"
            :project-id="projectId || undefined"
            :storekey="item.storekey"
          />
        </section>

        <div v-if="hasMore" class="script-browser-load-more">
          <el-button :loading="loadingMore" @click="loadMore">{{ loadingMore ? t('scripts.loadingMore') : t('scripts.loadMore') }}</el-button>
        </div>
      </template>
    </div>
    <HeartBurst :visible="heartVisible" :message="t('scripts.photoCompleted')" />
    <ScriptPhotoLightbox
      :open="previewItem !== null"
      :item="previewItem"
      :number="previewNumber"
      :project-id="projectId"
      @close="previewIndex = null"
    />
  </main>
</template>

<style scoped>
.script-browser-page { min-height: 100dvh; background: var(--page-gradient); }
.script-browser-shell { width: min(calc(100% - 24px), 880px); margin: 0 auto; padding: 0 0 calc(56px + env(safe-area-inset-bottom)); }
.script-browser-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 56px;
  padding-top: env(safe-area-inset-top);
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  -webkit-backdrop-filter: blur(24px) saturate(145%);
  backdrop-filter: blur(24px) saturate(145%);
}
.script-browser-topbar h1 { margin: 0; text-align: center; font-size: 17px; font-weight: 600; letter-spacing: -.02em; white-space: nowrap; }
.script-browser-back {
  display: inline-flex;
  justify-self: start;
  min-height: 44px;
  align-items: center;
  gap: 4px;
  padding: 0 10px 0 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: 15px;
}
.script-browser-back:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 8px; }
.script-browser-context {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 16px;
  padding: 24px 4px 20px;
}
.script-browser-context-copy { display: grid; min-width: 0; gap: 4px; }
.script-browser-eyebrow { margin: 0; color: var(--accent); font-family: var(--font-editorial); font-size: 14px; font-weight: 500; letter-spacing: 0; }
.script-browser-context h2 { margin: 0; overflow-wrap: anywhere; color: var(--ink); font-family: var(--font-editorial); font-size: clamp(28px, 4vw, 38px); font-weight: 500; letter-spacing: -.02em; line-height: 1.15; }
.script-browser-meta { margin: 0; color: var(--muted); font-family: var(--font-editorial); font-size: 13px; line-height: 1.5; }
.script-browser-count { flex: 0 0 auto; margin: 0; color: var(--muted); font-family: var(--font-editorial); font-size: 12px; white-space: nowrap; }
.script-layout-switch { display: grid; width: max-content; grid-auto-flow: column; gap: 2px; margin: -8px 0 14px auto; padding: 3px; border-radius: 14px; background: var(--surface-muted); }
.script-layout-switch button { min-height: 34px; padding: 0 13px; border: 0; border-radius: 10px; background: transparent; color: var(--muted); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap; }
.script-layout-switch button:hover { color: var(--ink); }
.script-layout-switch button[aria-pressed=true] { background: var(--surface); color: var(--ink); box-shadow: 0 1px 4px rgb(30 30 60 / 10%); font-weight: 600; }
.script-layout-switch button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.script-card-list { display: grid; gap: 16px; }
.script-browser-state { display: grid; min-height: 280px; place-items: center; align-content: center; gap: 12px; padding: 32px 20px; color: var(--muted); text-align: center; }
.script-browser-state p { margin: 0; line-height: 1.6; }
.script-browser-empty .el-icon { color: var(--accent); font-size: 42px; }
.script-browser-load-more { display: flex; justify-content: center; padding: 24px 0 0; }
.script-browser-state :deep(.loading-dot) { width: 24px; height: 24px; border-width: 3px; }
@media (max-width: 560px) {
  .script-browser-shell { width: calc(100% - 20px); padding-bottom: calc(36px + env(safe-area-inset-bottom)); }
  .script-browser-topbar { min-height: 52px; }
  .script-browser-topbar h1 { font-size: 16px; }
  .script-browser-back { font-size: 14px; }
  .script-browser-context { align-items: start; gap: 10px; padding: 18px 4px 14px; }
  .script-browser-context h2 { font-size: 30px; }
  .script-browser-count { margin-top: 18px; font-size: 11px; }
  .script-card-list { gap: 12px; }
}
</style>
