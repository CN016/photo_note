<script setup lang="ts">
import ContentZoom from '../components/ContentZoom.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, ArrowRight, Calendar, Camera, Check, Delete, Document, Files, More, Operation, Plus, Search, UploadFilled } from '@element-plus/icons-vue'
import ProjectShootingFields from '../projects/views/ProjectShootingFields.vue'
import { api } from '../api/client'
import { ApiError, type PageResult, type ProjectSaveInput, type ProjectShooting, type ProjectShotStatus, type ProjectShotStatusCounts, type ProjectSummary } from '../api/types'
import { projectUploadLimit } from '../projects/projectUploadLimit'
import { scheduleTitlePreview, shootingTimeLabel } from '../projects/workflowPresentation'

const { t, locale } = useI18n({ useScope: 'global' })
const router = useRouter()
const route = useRoute()
const records = ref<ProjectSummary[]>([])
const query = ref('')
const searchOpen = ref(false)
const activeShotStatus = ref<ProjectShotStatus | ''>('')
const shotStatuses: ProjectShotStatus[] = ['unfinished', 'in_progress', 'completed']
const shotStatusCounts = ref<ProjectShotStatusCounts>({ unfinished: 0, in_progress: 0, completed: 0 })
const completionBusyID = ref('')
const page = ref(1)
const pageSize = 20
const total = ref(0)
const loading = ref(true)
const failed = ref(false)
const dialogOpen = ref(false)
const saving = ref(false)
const title = ref('')
const shooting = ref<ProjectShooting>({ start_at: null, end_at: null, location: '', person: '', kind: '' })
const shootingError = ref('')
const coverEmoji = ref('')
const coverKey = ref('')
const coverFileName = ref('')
const coverPreview = ref('')
const coverLoading = ref(false)
const maxUploadBytes = ref(50 * 1024 * 1024)
const deletingID = ref('')
onBeforeRouteLeave(to => to.path !== '/spaces' || (!dialogOpen.value && !saving.value && !coverLoading.value && !deletingID.value))
const fileInput = ref<HTMLInputElement | null>(null)
const emojiPool = ['✨', '🌿', '🪴', '🌈', '🌙', '🧩', '🪄', '🪷', '🧸', '🌻', '🪐', '📚', '🎨', '🎧', '🧵', '☕']
let searchTimer: number | undefined
let loadGeneration = 0
const allStatusCount = computed(() => shotStatusCounts.value.unfinished + shotStatusCounts.value.in_progress + shotStatusCounts.value.completed)
const schedulePreview = computed(() => scheduleTitlePreview(
  shooting.value,
  locale.value,
  shooting.value.kind ? t(`projects.shooting.${shooting.value.kind}`) : '',
))

const emptyDocument = { type: 'doc', content: [{ type: 'paragraph' }] }

/** 每次新建自动从精选 emoji 中选一项，用户上传封面后才清空该字段。 */
function openCreate() {
  title.value = ''
  shooting.value = { start_at: null, end_at: null, location: '', person: '', kind: '' }
  shootingError.value = ''
  coverEmoji.value = emojiPool[Math.floor(Math.random() * emojiPool.length)]
  coverKey.value = ''
  coverFileName.value = ''
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
  coverPreview.value = ''
  dialogOpen.value = true
}

/** 以服务端压缩接口上传可选封面，页面仅保留 storekey 和短期预览 URL。 */
async function selectCover(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if ((event.target as HTMLInputElement).value) (event.target as HTMLInputElement).value = ''
  if (!file) return
  if (file.size > maxUploadBytes.value) { ElMessage.error(t('projects.fileTooLarge')); return }
  coverLoading.value = true
  try {
    const result = await api.uploadProjectCover(file)
    if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
    coverPreview.value = URL.createObjectURL(file)
    coverKey.value = result.storekey
    coverFileName.value = result.file_name
    coverEmoji.value = ''
  } catch { ElMessage.error(t('projects.saveError')) }
  finally { coverLoading.value = false }
}

function removeCover() {
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
  coverPreview.value = ''
  coverKey.value = ''
  coverFileName.value = ''
  coverEmoji.value = emojiPool[Math.floor(Math.random() * emojiPool.length)]
}

/** 新建操作先保存一个版本化空文档，再进入自动保存编辑器。 */
async function createProject() {
  if (!title.value.trim() || saving.value) return
  saving.value = true
  try {
    const input: ProjectSaveInput = {
      title: title.value.trim(), cover_emoji: coverEmoji.value, cover_image_key: coverKey.value,
      cover_file_name: coverFileName.value, shooting: { ...shooting.value }, document_schema_version: 1, document: emptyDocument, revision: 1,
    }
    const project = await api.createProject(input)
    dialogOpen.value = false
    await router.push(`/projects/${project.business_id}`)
  } catch (error) {
    shootingError.value = error instanceof ApiError && String(error.details?.field ?? '').startsWith('shooting') ? t('projects.shooting.invalid') : ''
    ElMessage.error(shootingError.value || t('projects.saveError'))
  }
  finally { saving.value = false }
}

/** 服务端分页检索项目；兼容旧版 Go 导出的首字母大写字段，异常响应进入可重试错误态。 */
async function loadProjects() {
  const generation = ++loadGeneration
  loading.value = true
  failed.value = false
  try {
    const result = await api.projects(page.value, pageSize, query.value, '', activeShotStatus.value) as PageResult<ProjectSummary> & { Items?: ProjectSummary[]; Total?: number; shot_status_counts?: ProjectShotStatusCounts }
    if (generation !== loadGeneration) return
    const items = Array.isArray(result?.items) ? result.items : result?.Items
    const resultTotal = typeof result?.total === 'number' ? result.total : result?.Total
    if (!Array.isArray(items) || typeof resultTotal !== 'number' || !Number.isFinite(resultTotal)) throw new Error('invalid_projects_response')
    records.value = items
    total.value = resultTotal
    shotStatusCounts.value = result.shot_status_counts ?? { unfinished: 0, in_progress: 0, completed: 0 }
  } catch { if (generation === loadGeneration) { records.value = []; total.value = 0; failed.value = true } }
  finally { if (generation === loadGeneration) loading.value = false }
}

/** 项目卡片菜单只负责进入脚本浏览或删除；脚本浏览是只读页面，不改变项目编辑状态。 */
function handleProjectCommand(command: string | number | object, item: ProjectSummary) {
  const action = String(command)
  if (action === 'scripts') { void router.push({ name: 'project-preview', params: { id: item.business_id }, query: { mode: 'preview' } }); return }
  if (action === 'delete') void removeProject(item)
}

/** 列表删除经确认后调用项目软删除接口；服务端保留历史灵感图和附件引用关系。 */
async function removeProject(item: ProjectSummary) {
  try {
    await ElMessageBox.confirm(t('projects.deleteConfirm'), t('projects.deleteConfirmTitle'), {
      confirmButtonText: t('projects.deleteProject'), cancelButtonText: t('projects.cancel'), type: 'warning',
    })
  } catch { return }
  deletingID.value = item.business_id
  try { await api.deleteProject(item.business_id); ElMessage.success(t('projects.deleteConfirmed')); await loadProjects() }
  catch { ElMessage.error(t('projects.saveError')) }
  finally { deletingID.value = '' }
}

/** 搜索框默认收起，保持参考图的极简标题栏；关闭时清空检索条件，避免隐藏筛选。 */
function toggleSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value && query.value) query.value = ''
}

/** 卡片副标题复用拍摄地点；地点为空时只隐藏副标题。 */
function cardSubtitle(record: ProjectSummary): string {
  return record.shooting.location.trim()
}

/** 卡片摘要只保留参考图里的时段和人物，地点已由副标题展示，类型留在编辑器中。 */
function cardShootingMeta(record: ProjectSummary): string {
  const source = record.shooting
  return [
    shootingTimeLabel(source, locale.value),
    source.person,
  ].filter(Boolean).join(' · ')
}

/** 卡片进度直接来自脚本照片实际完成数；手动全部完成且没有照片时显示满进度便于识别。 */
function progressPercent(record: ProjectSummary): number {
  if (record.shot_total <= 0) return record.shot_status === 'completed' ? 100 : 0
  return Math.min(100, Math.max(0, (record.shot_done / record.shot_total) * 100))
}

/** 卡片左下角完成状态是可点击按钮：勾选时项目与全部脚本照片显示已完成，取消时按实际照片数重算。 */
async function toggleShotCompletion(record: ProjectSummary) {
  if (completionBusyID.value) return
  completionBusyID.value = record.business_id
  try {
    await api.setProjectShotCompletion(record.business_id, { revision: record.revision, completed: record.shot_status !== 'completed' })
    await loadProjects()
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) ElMessage.error(t('projects.shotConflict'))
    else ElMessage.error(t('projects.saveError'))
  } finally {
    completionBusyID.value = ''
  }
}

watch(query, () => {
  page.value = 1
  if (searchTimer) window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => { void loadProjects() }, 250)
})
watch(page, () => { void loadProjects() })
watch(activeShotStatus, () => { if (page.value !== 1) page.value = 1; else void loadProjects() })
onMounted(() => {
  void loadProjects(); void projectUploadLimit().then(value => { maxUploadBytes.value = value })
  // 工作台“新建策划”直达：仅首次进入时消费查询参数，随后去掉参数避免刷新或后退时反复弹窗。
  if (route.query.create === '1') { openCreate(); void router.replace({ path: '/projects' }) }
})
onBeforeUnmount(() => {
  loadGeneration++
  if (searchTimer) window.clearTimeout(searchTimer)
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
})
</script>

<template>
  <ContentZoom><main id="main-content" class="projects-main gallery-main">
    <header class="projects-heading">
      <h1>{{ t('projects.title') }}</h1>
      <div class="projects-heading-actions">
        <button type="button" class="projects-icon-button" :class="{ active: searchOpen }" :aria-label="t('projects.search')" :aria-expanded="searchOpen" :title="t('projects.search')" @click="toggleSearch"><el-icon><Operation /></el-icon></button>
        <button type="button" class="projects-icon-button" :aria-label="t('projects.newProject')" :title="t('projects.newProject')" @click="openCreate"><el-icon><Plus /></el-icon></button>
      </div>
    </header>
    <div v-if="searchOpen" class="projects-search"><el-input v-model="query" clearable autofocus :placeholder="t('projects.searchPlaceholder')" :aria-label="t('projects.search')"><template #prefix><el-icon><Search /></el-icon></template></el-input></div>
    <div class="project-status-filters" role="group" :aria-label="t('projects.filterStatus')">
      <button type="button" :aria-pressed="activeShotStatus === ''" @click="activeShotStatus = ''">{{ t('projects.allStatuses') }}<span class="sr-only">{{ new Intl.NumberFormat(locale).format(allStatusCount) }}</span></button>
      <button v-for="status in shotStatuses" :key="status" type="button" :aria-pressed="activeShotStatus === status" @click="activeShotStatus = status">{{ t(`projects.shotStatus.${status}`) }}<span class="sr-only">{{ new Intl.NumberFormat(locale).format(shotStatusCounts[status]) }}</span></button>
    </div>
    <div v-if="loading" class="projects-status" role="status">{{ t('common.loading') }}</div>
    <div v-else-if="failed" class="projects-status projects-error"><p>{{ t('projects.loadError') }}</p><el-button @click="loadProjects">{{ t('common.retry') }}</el-button></div>
    <section v-else-if="records.length" class="projects-grid" :aria-label="t('projects.title')">
      <article v-for="record in records" :key="record.business_id" class="project-card">
        <RouterLink class="project-card-link" :data-shared-transition="record.business_id" :to="`/projects/${record.business_id}`">
          <span class="project-card-copy">
            <strong>{{ record.title }}</strong>
            <small v-if="cardSubtitle(record)" class="project-subtitle">{{ cardSubtitle(record) }}</small>
            <small v-if="cardShootingMeta(record)" class="project-shoot-meta"><el-icon><Calendar /></el-icon>{{ cardShootingMeta(record) }}</small>
          </span>
        </RouterLink>
        <el-dropdown class="project-card-menu" trigger="click" @command="handleProjectCommand($event, record)">
          <el-button text :loading="deletingID === record.business_id" :aria-label="t('projects.projectActions')"><el-icon><More /></el-icon></el-button>
          <template #dropdown><el-dropdown-menu><el-dropdown-item command="scripts"><el-icon><Document /></el-icon>{{ t('common.scriptBrowser') }}</el-dropdown-item><el-dropdown-item command="delete"><el-icon><Delete /></el-icon>{{ t('projects.deleteProject') }}</el-dropdown-item></el-dropdown-menu></template>
        </el-dropdown>
        <div class="project-progress-row">
          <div class="project-progress-track" role="progressbar" :aria-label="t('projects.shotProgress')" aria-valuemin="0" :aria-valuemax="record.shot_total" :aria-valuenow="record.shot_done">
            <span class="project-progress-fill" :style="{ width: `${progressPercent(record)}%` }" />
          </div>
          <span class="project-progress-count">{{ record.shot_done }}/{{ record.shot_total }}</span>
        </div>
        <div class="project-card-footer">
          <button type="button" class="project-shot-status" :class="`is-${record.shot_status}`" :aria-pressed="record.shot_status === 'completed'" :aria-label="t('projects.shotCompletionAction')" :title="t('projects.shotCompletionAction')" :disabled="Boolean(completionBusyID)" @click="toggleShotCompletion(record)">
            <el-icon v-if="record.shot_status === 'completed'" aria-hidden="true"><Check /></el-icon>
            <span v-else class="project-shot-status-dot" aria-hidden="true" />
            <span>{{ t(`projects.shotStatus.${record.shot_status}`) }}</span>
          </button>
          <RouterLink class="project-card-start" :to="{ name: 'project-preview', params: { id: record.business_id }, query: { mode: 'preview' } }" :aria-label="t('common.scriptBrowser')"><el-icon><Camera /></el-icon><span>{{ t('common.scriptBrowser') }}</span></RouterLink>
        </div>
      </article>
    </section>
    <section v-else class="projects-empty"><el-icon><Files /></el-icon><h2>{{ t('projects.emptyTitle') }}</h2></section>
    <div v-if="total > pageSize" class="projects-pagination">
      <el-button :icon="ArrowLeft" :title="t('projects.viewer.previous')" :aria-label="t('projects.viewer.previous')" :disabled="loading || page <= 1" @click="page -= 1" /><span>{{ page }} / {{ Math.ceil(total / pageSize) }}</span><el-button :icon="ArrowRight" :title="t('projects.viewer.next')" :aria-label="t('projects.viewer.next')" :disabled="loading || page >= Math.ceil(total / pageSize)" @click="page += 1" />
    </div>
  </main></ContentZoom>

  <el-dialog v-model="dialogOpen" class="project-create-dialog" top="5vh" width="min(680px, calc(100vw - 24px))" :title="t('projects.createTitle')" destroy-on-close>
    <el-form label-position="top" @submit.prevent="createProject">
      <el-form-item :label="t('projects.titleLabel')" required><el-input v-model="title" maxlength="120" show-word-limit autofocus :placeholder="t('projects.titlePlaceholder')" @keyup.enter="createProject" /></el-form-item>
      <ProjectShootingFields v-model="shooting" :read-only="saving" :error="shootingError" compact />
      <p v-if="schedulePreview" class="auto-schedule-preview"><el-icon><Calendar /></el-icon><span>{{ t('projects.shooting.schedulePreview') }}</span><strong>{{ schedulePreview }}</strong></p>
      <el-form-item><template #label><span>{{ t('projects.coverLabel') }}</span><small class="project-cover-optional">{{ t('projects.coverOptional') }}</small></template>
        <div class="project-cover-select">
          <img v-if="coverPreview" :src="coverPreview" alt="" />
          <span v-else class="project-cover-emoji">{{ coverEmoji }}</span>
          <div><el-button :icon="UploadFilled" :loading="coverLoading" @click="fileInput?.click()">{{ coverKey ? t('projects.changeCover') : t('projects.chooseCover') }}</el-button><el-button v-if="coverKey" text @click="removeCover">{{ t('common.remove') }}</el-button></div>
        </div>
        <input ref="fileInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/gif" @change="selectCover" />
      </el-form-item>
    </el-form>
    <template #footer><el-button @click="dialogOpen = false">{{ t('projects.cancel') }}</el-button><el-button type="primary" :loading="saving" :disabled="!title.trim() || coverLoading" @click="createProject">{{ t('projects.create') }}</el-button></template>
  </el-dialog>
</template>

<style scoped>
/* 项目列表使用参考图的浅紫灰背景、白色圆角卡片、淡紫蓝图标与分段筛选；状态语义保持现有流程。 */
.projects-main { min-height: 100svh; padding-top: 36px; padding-bottom: 92px; }
.projects-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.projects-heading h1 { margin: 0; color: var(--ink); font-size: clamp(28px, 3vw, 36px); font-weight: 700; letter-spacing: -.03em; line-height: 1.12; }
.projects-heading-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 2px; }
.projects-icon-button { display: grid; width: 44px; height: 44px; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--accent); font-size: 22px; cursor: pointer; transition: background-color .18s ease, transform .18s ease; }
.projects-icon-button:hover { background: var(--accent-soft); }
.projects-icon-button:active { transform: scale(.94); }
.projects-icon-button.active { background: var(--accent-soft); }
.projects-icon-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.projects-search { max-width: 520px; margin: 0 0 14px; }
.projects-search :deep(.el-input__wrapper) { min-height: 44px; border-radius: 16px !important; background: var(--surface) !important; box-shadow: inset 0 0 0 1px var(--line) !important; }
.project-status-filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px; width: min(100%, 480px); min-height: 44px; margin: 0 0 18px; padding: 3px; border-radius: 16px; background: var(--surface-muted); }
.project-status-filters button { min-width: 0; min-height: 38px; padding: 0 10px; border: 0; border-radius: 12px; background: transparent; color: var(--muted); font: inherit; font-size: 13px; font-weight: 500; white-space: nowrap; cursor: pointer; transition: background-color .18s ease, color .18s ease, box-shadow .18s ease; }
.project-status-filters button:hover { color: var(--ink); }
.project-status-filters button[aria-pressed=true] { background: var(--surface); color: var(--ink); box-shadow: 0 1px 4px rgb(30 30 60 / 10%); font-weight: 600; }
.project-status-filters button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.projects-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
.project-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "link menu" "progress progress" "footer footer"; column-gap: 4px; min-width: 0; padding: 18px 16px 14px 18px; border: 0; border-radius: var(--radius-card); background: var(--surface); box-shadow: 0 1px 2px rgb(30 30 60 / 4%), 0 10px 30px rgb(80 82 130 / 7%); transition: box-shadow .2s ease, transform .2s ease; }
.project-card:hover { box-shadow: 0 2px 4px rgb(30 30 60 / 5%), 0 16px 38px rgb(80 82 130 / 11%); }
.project-card-link { grid-area: link; display: flex; min-width: 0; align-items: center; gap: 16px; color: inherit; text-decoration: none; }
.project-card-menu { grid-area: menu; align-self: start; margin: -8px -8px 0 0; }
.project-card-menu :deep(.el-button) { width: 40px; height: 40px; min-width: 40px; min-height: 40px; border-radius: 50%; color: var(--muted); }
.project-card-menu :deep(.el-button:hover) { background: var(--surface-soft); color: var(--ink); }
.project-card-copy { display: grid; min-width: 0; flex: 1; align-content: center; gap: 4px; }
.project-card-copy strong { overflow: hidden; color: var(--ink); font-size: 16px; font-weight: 600; line-height: 1.25; letter-spacing: -.02em; text-overflow: ellipsis; white-space: nowrap; }
.project-subtitle { overflow: hidden; color: var(--muted); font-size: 13px; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
.project-card-copy small { color: var(--muted); font-size: 12px; line-height: 1.35; }
.project-shoot-meta { display: flex; min-width: 0; align-items: center; gap: 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project-shoot-meta .el-icon { flex: 0 0 auto; font-size: 13px; }
.project-progress-row { grid-area: progress; display: flex; align-items: center; gap: 8px; margin-top: 14px; }
.project-progress-track { position: relative; height: 3px; flex: 1; overflow: hidden; border-radius: 999px; background: var(--surface-muted); }
.project-progress-fill { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .3s var(--ease-spring); }
.project-progress-count { flex: 0 0 auto; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.project-card-footer { grid-area: footer; display: flex; min-height: 38px; align-items: center; justify-content: space-between; gap: 10px; margin-top: 6px; }
.project-shot-status { display: inline-flex; min-height: 38px; align-items: center; gap: 7px; padding: 0 4px; border: 0; background: transparent; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.project-shot-status.is-unfinished { color: var(--danger); }
.project-shot-status.is-in_progress { color: var(--warning); }
.project-shot-status.is-completed { color: var(--success); }
.project-shot-status:disabled { cursor: wait; opacity: .58; }
.project-shot-status:focus-visible { border-radius: 6px; outline: 2px solid var(--accent); outline-offset: 2px; }
.project-shot-status .el-icon { font-size: 17px; }
.project-shot-status-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 13%, transparent); }
.project-card-start { display: inline-flex; min-height: 38px; align-items: center; gap: 6px; margin-left: auto; padding: 0 2px; color: var(--accent); font-size: 13px; font-weight: 600; letter-spacing: -.01em; text-decoration: none; }
.project-card-start .el-icon { font-size: 18px; }
.project-card-start:hover { color: var(--accent-hover); }
.project-card-start:focus-visible { border-radius: 6px; outline: 2px solid var(--accent); outline-offset: 4px; }
.projects-status, .projects-empty { display: grid; min-height: 220px; justify-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.projects-error p, .projects-empty p { margin: 0; }
.projects-empty > .el-icon { font-size: 36px; color: var(--accent); }
.projects-empty h2 { margin: 0; color: var(--ink); font-size: 18px; }
.projects-pagination { display: flex; justify-content: center; align-items: center; gap: 16px; margin-top: 24px; color: var(--muted); }
.project-cover-optional { display: block; margin-top: 3px; color: var(--muted); font-size: 12px; font-weight: 400; }
:global(.project-create-dialog .el-dialog__body) { max-height: calc(100svh - 190px); overflow-y: auto; overscroll-behavior: contain; }
.auto-schedule-preview { display: flex; align-items: center; gap: 8px; margin: -2px 0 20px; padding: 10px 12px; border-radius: 8px; background: var(--surface-muted); color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.auto-schedule-preview .el-icon { flex: 0 0 auto; color: var(--accent); }
.auto-schedule-preview strong { color: var(--ink); font-weight: 500; }
.project-cover-select { display: flex; min-height: 92px; align-items: center; gap: 16px; }
.project-cover-select > img, .project-cover-emoji { display: grid; width: 74px; height: 74px; place-items: center; border-radius: var(--radius-control); background: var(--surface-muted); object-fit: cover; font-size: 36px; }
.project-cover-select > div { display: flex; flex-wrap: wrap; gap: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }
@media (max-width: 768px) {
  .projects-main { padding-top: 16px; padding-bottom: 108px; }
  .projects-heading { align-items: center; margin-bottom: 14px; }
  .projects-heading h1 { font-size: 32px; }
  .projects-search { margin: 0 0 12px; }
  .project-status-filters { width: 100%; margin: 0 0 16px; }
  .projects-grid { grid-template-columns: 1fr; gap: 14px; }
  .project-card { column-gap: 2px; padding: 16px 14px 12px 16px; }
  .project-card-link { gap: 13px; }
  .project-card-menu { margin: -6px -8px 0 0; }
  .project-card-menu :deep(.el-button) { width: 44px; height: 44px; min-width: 44px; min-height: 44px; }
  .project-progress-row { margin-top: 12px; }
  .project-card-footer { margin-top: 4px; }
}
@media (max-width: 380px) {
  .project-card-copy .project-shoot-meta { align-items: flex-start; overflow: visible; font-size: 11px; line-height: 1.35; text-overflow: clip; white-space: normal; }
}
@media (max-width: 768px) { .projects-pagination :deep(.el-button) { min-width: 44px; min-height: 44px; } }
@media (max-width: 768px) { :global(.project-create-dialog .el-dialog__body) { max-height: calc(100svh - 270px); } }
</style>
