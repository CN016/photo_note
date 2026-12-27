<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, Calendar, Camera, EditPen, Picture } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { ProjectRecord } from '../api/types'
import ScriptCard from '../components/ScriptCard.vue'
import ScriptPhotoTile from '../components/ScriptPhotoTile.vue'
import ScriptPhotoLightbox from '../components/ScriptPhotoLightbox.vue'
import { loadProjectScriptImages, type ProjectScriptImage } from '../scripts/projectScriptData'
import { shootingTimeLabel } from '../projects/workflowPresentation'

const { t, locale } = useI18n({ useScope: 'global' })
const route = useRoute()
const router = useRouter()
const projectID = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const project = ref<ProjectRecord | null>(null)
const items = ref<ProjectScriptImage[]>([])
const loading = ref(true)
const error = ref('')
const previewIndex = ref<number | null>(null)
const requestVersion = ref(0)
const projectMeta = computed(() => {
  if (!project.value) return ''
  const shooting = project.value.shooting
  return [
    shootingTimeLabel(shooting, locale.value),
    shooting.location.trim(),
    shooting.person.trim(),
  ].filter(Boolean).join(' · ')
})
const previewItem = computed(() => previewIndex.value === null ? null : items.value[previewIndex.value] ?? null)
const previewNumber = computed(() => (previewIndex.value ?? 0) + 1)
const allComplete = computed(() => Boolean(project.value?.shot_override))

/** 项目详情默认只读展示；编辑和正文排空仍在原编辑器中进行。 */
async function loadProject(): Promise<void> {
  const version = ++requestVersion.value
  loading.value = true
  error.value = ''
  project.value = null
  items.value = []
  previewIndex.value = null
  try {
    const record = await api.project(projectID.value)
    if (version !== requestVersion.value) return
    project.value = record
    const pictures = await loadProjectScriptImages(record.document, t('scripts.image'))
    if (version !== requestVersion.value) return
    items.value = pictures
  } catch {
    if (version === requestVersion.value) error.value = t('projectPreview.loadError')
  } finally {
    if (version === requestVersion.value) loading.value = false
  }
}

/** 回到来源项目列表；从其他入口进入时回退到列表页。 */
function goBack(): void {
  const back = window.history.state?.back
  if (typeof back === 'string' && back.startsWith('/') && back !== `/projects/${projectID.value}` && !['/login', '/register', '/maintenance'].includes(back)) {
    router.back()
    return
  }
  void router.push('/projects')
}

function openEdit(): void {
  void router.push({ path: `/projects/${encodeURIComponent(projectID.value)}/edit`, query: { from: 'preview' } })
}

function openScriptPreview(): void {
  void router.push({ name: 'scripts', query: { project: projectID.value } })
}

function isPhotoCompleted(item: ProjectScriptImage): boolean {
  return Boolean(allComplete.value || item.shotCompleted)
}

watch(projectID, () => { void loadProject() }, { immediate: true })
onBeforeUnmount(() => { requestVersion.value += 1 })
</script>

<template>
  <div class="project-preview-page">
    <main id="main-content" class="project-preview-shell">
      <header class="project-preview-topbar">
        <button type="button" class="project-preview-back" @click="goBack">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
          <span>{{ t('projectPreview.back') }}</span>
        </button>
        <div v-if="project" class="project-preview-actions">
          <button type="button" class="project-preview-action" @click="openScriptPreview"><el-icon aria-hidden="true"><Camera /></el-icon><span>{{ t('common.scriptBrowser') }}</span></button>
          <button type="button" class="project-preview-action" @click="openEdit"><el-icon aria-hidden="true"><EditPen /></el-icon><span>{{ t('projectPreview.edit') }}</span></button>
        </div>
      </header>

      <section v-if="loading" class="project-preview-state" role="status"><span class="loading-dot" aria-hidden="true" /><p>{{ t('projectPreview.loading') }}</p></section>
      <section v-else-if="error" class="project-preview-state" role="alert"><p>{{ error }}</p><el-button @click="loadProject">{{ t('projectPreview.retry') }}</el-button></section>

      <template v-else-if="project">
        <section class="project-preview-hero">
          <h1>{{ project.title || t('projectPreview.titleFallback') }}</h1>
          <p v-if="projectMeta" class="project-preview-meta"><el-icon aria-hidden="true"><Calendar /></el-icon>{{ projectMeta }}</p>
        </section>

        <section class="project-preview-section" :aria-label="t('projectPreview.photos')">
          <header class="project-preview-section-heading">
            <h2>{{ t('projectPreview.photos') }}</h2>
            <span v-if="items.length">{{ t('projectPreview.photoCount', { count: items.length }) }}</span>
          </header>
          <div v-if="items.length" class="project-preview-photo-grid">
            <div v-for="(item, index) in items" :key="`${item.nodePath.join('.')}:${index}`" class="project-preview-photo-cell">
              <ScriptPhotoTile
                :item="item"
                :number="index + 1"
                :completed="isPhotoCompleted(item)"
                :project-id="projectID"
                @click="previewIndex = index"
              />
            </div>
          </div>
          <div v-else class="project-preview-empty">
            <el-icon aria-hidden="true"><Picture /></el-icon>
            <strong>{{ t('projectPreview.emptyTitle') }}</strong>
            <p>{{ t('projectPreview.emptyHint') }}</p>
          </div>
        </section>

        <section v-if="items.length" class="project-preview-section" :aria-label="t('projectPreview.script')">
          <header class="project-preview-section-heading">
            <h2>{{ t('projectPreview.script') }}</h2>
          </header>
          <div class="project-preview-script-list">
            <ScriptCard
              v-for="(item, index) in items"
              :key="`${item.nodePath.join('.')}:${index}`"
              :number="index + 1"
              :record="item.record"
              :file-name="item.fileName"
              :project-id="projectID"
              :storekey="item.storekey"
              variant="project"
            />
          </div>
        </section>
      </template>
    </main>
    <ScriptPhotoLightbox
      :open="previewItem !== null"
      :item="previewItem"
      :number="previewNumber"
      :project-id="projectID"
      @close="previewIndex = null"
    />
  </div>
</template>

<style scoped>
.project-preview-page {
  min-height: 100dvh;
  padding-bottom: calc(24px + env(safe-area-inset-bottom));
  background: var(--page-gradient);
}
.project-preview-shell {
  width: min(calc(100% - 24px), 880px);
  margin: 0 auto;
}
.project-preview-topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 56px;
  padding-top: env(safe-area-inset-top);
  border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--surface) 91%, transparent);
  -webkit-backdrop-filter: blur(22px) saturate(145%);
  backdrop-filter: blur(22px) saturate(145%);
}
.project-preview-back {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  gap: 4px;
  padding: 0 10px 0 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  white-space: nowrap;
}
.project-preview-back:focus-visible,
.project-preview-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 10px; }
.project-preview-actions { display: flex; align-items: center; gap: 4px; min-width: 0; }
.project-preview-action {
  display: inline-flex;
  min-height: 40px;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.project-preview-action:hover { background: var(--accent-soft); }
.project-preview-action .el-icon { font-size: 17px; }
.project-preview-state { display: grid; min-height: 60vh; place-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.project-preview-state p { margin: 0; }
.project-preview-hero { display: grid; gap: 7px; padding: 22px 2px 16px; }
.project-preview-hero h1 { margin: 0; overflow-wrap: anywhere; color: var(--ink); font-size: clamp(27px, 4vw, 36px); font-weight: 700; letter-spacing: -.035em; line-height: 1.14; }
.project-preview-meta { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
.project-preview-meta .el-icon { flex: 0 0 auto; margin-top: 2px; font-size: 14px; }
.project-preview-section { margin-top: 4px; padding: 16px 0 4px; border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent); }
.project-preview-section-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.project-preview-section-heading h2 { margin: 0; color: var(--ink); font-size: 16px; font-weight: 600; letter-spacing: -.02em; }
.project-preview-section-heading span { color: var(--muted); font-size: 12px; }
.project-preview-photo-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.project-preview-photo-cell { position: relative; min-width: 0; aspect-ratio: 2 / 3; overflow: hidden; border-radius: 10px; }
.project-preview-photo-cell :deep(.script-photo-tile) { border-radius: inherit; }
.project-preview-empty { display: grid; justify-items: center; gap: 7px; padding: 28px 16px; color: var(--muted); text-align: center; }
.project-preview-empty .el-icon { color: var(--accent); font-size: 32px; }
.project-preview-empty strong { color: var(--ink); font-size: 15px; font-weight: 500; }
.project-preview-empty p { margin: 0; font-size: 12px; line-height: 1.55; }
.project-preview-script-list { display: grid; gap: 16px; }
@media (min-width: 900px) {
  .project-preview-photo-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
}
@media (max-width: 560px) {
  .project-preview-topbar { gap: 6px; min-height: 52px; }
  .project-preview-back { font-size: 13px; padding-right: 4px; }
  .project-preview-actions { gap: 0; }
  .project-preview-action { min-height: 38px; padding: 0 6px; font-size: 11px; }
  .project-preview-action .el-icon { font-size: 16px; }
  .project-preview-hero { padding: 16px 2px 12px; }
  .project-preview-hero h1 { font-size: 28px; }
  .project-preview-section { padding-top: 12px; }
  .project-preview-script-list { gap: 12px; }
}
</style>
