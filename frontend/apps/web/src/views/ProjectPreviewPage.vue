<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ArrowLeft, Calendar, EditPen, Notebook, Picture, Plus, Upload, View } from '@element-plus/icons-vue'
import { api } from '../api/client'
import type { InspirationRecord, ProjectRecord, ProjectSaveInput } from '../api/types'
import { backendHealthState } from '../backendHealth'
import ProjectScriptPager from '../components/ProjectScriptPager.vue'
import ScriptPhotoLightbox from '../components/ScriptPhotoLightbox.vue'
import HeartBurst from '../components/HeartBurst.vue'
import ProjectInspirationPicker from '../projects/views/ProjectInspirationPicker.vue'
import { restoreInspirationPickerAfterMount, type InspirationPickerRestore } from '../projects/inspirationPickerRestore'
import { loadProjectScriptImages, type ProjectScriptImage } from '../scripts/projectScriptData'
import { shootingTimeLabel } from '../projects/workflowPresentation'
import { createProjectInspiration } from '../projects/createProjectInspiration'
import { backendSupportsProjectCardDetails, projectShootingSavePayload } from '../projects/projectBackendCompatibility'
import { swapProjectImageNodes } from '../projects/projectScriptReorder'
import { fallbackProjectUploadLimit, projectUploadLimit } from '../projects/projectUploadLimit'
import { ensureProjectScriptTemplate, richHtmlToPlainText } from '../projects/richText'

/**
 * 拍摄脚本详情：?mode=preview 为只读预览，无 mode 时保留脚本编辑兼容；
 * 项目卡片与新建流程进入 /projects/:id/edit 的笔记编辑页。
 * 页面不显示照片网格，只保留拍摄照片总张数和可增删图片的入口；拍摄脚本模块固定高度、
 * 按矩阵分页展示图片块。编辑模式下块内文字直接编辑、图片点击进入灵感图详情；
 * 预览模式下文字可选中复制、图片点击全屏无级缩放。
 */
const { t, locale } = useI18n({ useScope: 'global' })
const route = useRoute()
const router = useRouter()
const projectID = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const previewMode = computed(() => route.query.mode === 'preview')
const editMode = computed(() => !previewMode.value)
const project = ref<ProjectRecord | null>(null)
const items = ref<ProjectScriptImage[]>([])
const loading = ref(true)
const error = ref('')
const previewIndex = ref<number | null>(null)
const requestVersion = ref(0)
const refreshVersion = ref(0)
const completionBusyIndex = ref<number | null>(null)
const heartVisible = ref(false)
let heartTimer: number | undefined
const pickerOpen = ref(false)
/** 从灵感图详情返回时用于恢复选择器（筛选、页码、已添加计数与滚动位置）；普通打开前会清空。 */
const pickerRestore = ref<InspirationPickerRestore | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const addingPhotos = ref(false)
const reorderingImages = ref(false)
const maxUploadBytes = ref(fallbackProjectUploadLimit)
const pager = ref<InstanceType<typeof ProjectScriptPager> | null>(null)
/** 当前策划正文已引用的灵感图 id；选择器打开时据此显示已添加，避免重复插入同一张图。 */
const pickerExistingIds = computed(() => items.value.flatMap(item => item.record ? [item.record.business_id] : []))
/** 选择器连续点 + 时串行写入：项目保存依赖 revision，并发 append 会读取同一版本而互相覆盖或冲突。 */
let inspirationAddQueue: Promise<unknown> = Promise.resolve()
/** 第一行右侧页码由分页模块通过 page-change 同步；无图片时保持 1 / 1。 */
const scriptPage = ref(1)
const scriptPageCount = ref(1)
const saveState = ref<'saved' | 'unsaved' | 'saving' | 'error'>('saved')
const pendingIDs = new Set<string>()
const failedIDs = new Set<string>()
const dirtyVersions = new Map<string, number>()
const saveTimers = new Map<string, number>()
const savingPromises = new Map<string, Promise<boolean>>()
let focusTimer: number | undefined

const projectMeta = computed(() => {
  if (!project.value) return ''
  const shooting = project.value.shooting
  return [
    (shooting.content ?? '').trim(),
    shootingTimeLabel(shooting, locale.value),
    shooting.location.trim(),
    shooting.person.trim(),
  ].filter(Boolean).join(' · ')
})
const previewItem = computed(() => previewIndex.value === null ? null : items.value[previewIndex.value] ?? null)
const previewNumber = computed(() => (previewIndex.value ?? 0) + 1)
function handlePageChange(current: number, total: number): void {
  scriptPage.value = current
  scriptPageCount.value = total
}
/** 读取项目和全部引用图片的灵感图详情；图片详情并行读取，单张失败仍保留占位。 */
async function loadProject(): Promise<void> {
  const version = ++requestVersion.value
  refreshVersion.value += 1
  loading.value = true
  error.value = ''
  project.value = null
  items.value = []
  previewIndex.value = null
  scriptPage.value = 1
  scriptPageCount.value = 1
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

/** 返回项目列表；来自其他站内页面时按历史返回，避免在预览/编辑切换后回到重复层级。 */
function goBack(): void {
  const back = window.history.state?.back
  if (typeof back === 'string' && back.startsWith('/') && back !== `/projects/${projectID.value}` && !['/login', '/register', '/maintenance'].includes(back)) {
    router.back()
    return
  }
  void router.push('/projects')
}

/** 脚本编辑与只读预览共用脚本卡片；切到预览前先排空块内待保存文字。 */
async function togglePreviewMode(): Promise<void> {
  if (editMode.value) {
    const saved = await flushAllSaves()
    if (!saved) return
  }
  const query = { ...route.query }
  if (previewMode.value) delete query.mode
  else query.mode = 'preview'
  await router.replace({ query })
}

/** 笔记与录音是独立入口，保留文字、图片附件和录音的连续记录体验。 */
async function openNoteEditor(): Promise<void> {
  if (editMode.value) {
    const saved = await flushAllSaves()
    if (!saved) return
  }
  await router.push({ name: 'project-editor', params: { id: projectID.value }, query: { from: 'preview' } })
}

function showHeart(): void {
  heartVisible.value = false
  if (heartTimer) window.clearTimeout(heartTimer)
  window.setTimeout(() => { heartVisible.value = true }, 0)
  heartTimer = window.setTimeout(() => { heartVisible.value = false; heartTimer = undefined }, 1500)
}

/** 与单张完成接口保持一致地更新本地文档：覆盖态逐张切换时先全部标记完成，再切换目标节点。 */
function documentWithShotCompleted(document: Record<string, unknown>, path: number[], desired: boolean, materialize: boolean): Record<string, unknown> {
  const next = JSON.parse(JSON.stringify(document)) as Record<string, unknown>
  const markImages = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    const node = value as Record<string, unknown>
    const attrs = node.attrs && typeof node.attrs === 'object' ? node.attrs as Record<string, unknown> : null
    const isImage = node.type === 'inspirationImage' || (node.type === 'projectAttachment' && String(attrs?.contentType ?? '').startsWith('image/'))
    if (isImage && attrs) attrs.shotCompleted = true
    if (Array.isArray(node.content)) node.content.forEach(markImages)
  }
  if (materialize) markImages(next)
  let parent: Record<string, unknown> | null = next
  for (let depth = 0; depth < path.length; depth += 1) {
    const content = parent?.content
    if (!Array.isArray(content)) return next
    const child = content[path[depth]]
    if (!child || typeof child !== 'object') return next
    if (depth === path.length - 1) {
      const attrs = (child as Record<string, unknown>).attrs
      const nextAttrs = attrs && typeof attrs === 'object' ? { ...(attrs as Record<string, unknown>), shotCompleted: desired } : { shotCompleted: desired }
      ;(child as Record<string, unknown>).attrs = nextAttrs
    }
    parent = child as Record<string, unknown>
  }
  return next
}

async function handleOpenImage(index: number): Promise<void> {
  const item = items.value[index]
  if (!item) return
  if (previewMode.value || !item.record) {
    previewIndex.value = index
    return
  }
  // 点击图片进入灵感图详情前，先保存块内尚未落盘的备注/锚点文字。
  const saved = await flushAllSaves()
  if (!saved) return
  await router.push({
    path: `/inspirations/${encodeURIComponent(item.record.business_id)}`,
    query: { from: 'project', returnTo: `/projects/${encodeURIComponent(projectID.value)}` },
  })
}

/** 编辑态图片角标切换单张拍摄完成；与列表右侧“全部完成”一样由服务端重算三态。 */
async function toggleCompletion(index: number): Promise<void> {
  const item = items.value[index]
  const current = project.value
  if (!item || !current || !projectID.value || completionBusyIndex.value !== null) return
  completionBusyIndex.value = index
  const previousOverride = current.shot_override
  const desired = !(previousOverride || item.shotCompleted)
  try {
    const state = await api.setProjectShotItem(projectID.value, {
      revision: current.revision,
      path: item.nodePath,
      completed: desired,
    })
    if (project.value?.business_id === current.business_id) {
      const materialize = previousOverride && !state.shot_override
      items.value = items.value.map((photo, photoIndex) => {
        if (photoIndex === index) return { ...photo, shotCompleted: desired }
        if (materialize) return { ...photo, shotCompleted: true }
        return photo
      })
      project.value = {
        ...current,
        // 本地正文同步完成标记，避免之后添加图片保存整份正文时把完成状态写回旧值。
        document: documentWithShotCompleted(current.document, item.nodePath, desired, materialize),
        revision: state.revision,
        shot_override: state.shot_override,
        shot_status: state.shot_status,
        shot_done: state.shot_done,
        shot_total: state.shot_total,
      }
      if (desired) showHeart()
    }
  } catch {
    if (project.value?.business_id === current.business_id) ElMessage.error(t('scripts.photoSaveError'))
  } finally {
    completionBusyIndex.value = null
  }
}

function findRecord(id: string): InspirationRecord | undefined {
  for (const item of items.value) {
    if (item.record?.business_id === id) return item.record
  }
  return undefined
}

/** 用新的记录对象替换所有引用同一灵感图的图片块，保证块内文字、锚点与缩略图同步刷新。 */
function replaceRecordData(id: string, data: Record<string, unknown>): void {
  let changed = false
  const next = items.value.map(item => {
    if (item.record?.business_id !== id) return item
    changed = true
    return { ...item, record: { ...item.record, data } }
  })
  if (changed) items.value = next
}

function updateSaveState(): void {
  if (savingPromises.size) saveState.value = 'saving'
  else if (failedIDs.size) saveState.value = 'error'
  else if (pendingIDs.size) saveState.value = 'unsaved'
  else saveState.value = 'saved'
}

function markRecordDirty(id: string): void {
  failedIDs.delete(id)
  dirtyVersions.set(id, (dirtyVersions.get(id) ?? 0) + 1)
  pendingIDs.add(id)
  saveState.value = 'unsaved'
  const existing = saveTimers.get(id)
  if (existing) window.clearTimeout(existing)
  saveTimers.set(id, window.setTimeout(() => {
    saveTimers.delete(id)
    void flushRecord(id)
  }, 650))
}

/** 块备注使用灵感图 data 的 image_note 与带来源校验的富文本字段，兼容原灵感详情和脚本浏览。 */
function handleNoteUpdate(item: ProjectScriptImage, html: string): void {
  const record = item.record
  if (!record) return
  const plain = richHtmlToPlainText(html)
  replaceRecordData(record.business_id, { ...record.data, image_note: plain, image_note_html: html, image_note_source: plain })
  markRecordDirty(record.business_id)
}

/** 块内锚点文字编辑只修改 note，保留原锚点坐标与缩放倍率；在灵感详情中仍可拖动/新增锚点。 */
function handleAnchorUpdate(item: ProjectScriptImage, rawIndex: number, note: string): void {
  const record = item.record
  if (!record) return
  const anchors = Array.isArray(record.data.anchors) ? [...record.data.anchors] : []
  const current = anchors[rawIndex]
  if (!current || typeof current !== 'object') return
  anchors[rawIndex] = { ...(current as Record<string, unknown>), note: note.slice(0, 500) }
  replaceRecordData(record.business_id, { ...record.data, anchors })
  markRecordDirty(record.business_id)
}

/** 同一灵感图可能被多个图片块引用，保存时从共享记录读取最新值，避免旧快照覆盖刚输入的文本。 */
async function flushRecord(id: string): Promise<boolean> {
  const timer = saveTimers.get(id)
  if (timer) {
    window.clearTimeout(timer)
    saveTimers.delete(id)
  }
  const inflight = savingPromises.get(id)
  if (inflight) {
    const ok = await inflight
    if (!ok) return false
    return pendingIDs.has(id) ? flushRecord(id) : true
  }
  if (!pendingIDs.has(id)) return true
  const record = findRecord(id)
  if (!record) {
    pendingIDs.delete(id)
    updateSaveState()
    return true
  }
  const version = dirtyVersions.get(id) ?? 0
  pendingIDs.delete(id)
  saveState.value = 'saving'
  const task = (async () => {
    try {
      const updated = await api.updateInspiration(id, { ...record.data })
      failedIDs.delete(id)
      if ((dirtyVersions.get(id) ?? 0) === version) {
        // 只同步 data，不更新本地 updated_at，避免缩略图因文本保存而重新下载/闪动。
        replaceRecordData(id, updated.data)
      }
      return true
    } catch {
      pendingIDs.add(id)
      failedIDs.add(id)
      ElMessage.error(t('projectPreview.saveError'))
      return false
    } finally {
      savingPromises.delete(id)
      updateSaveState()
    }
  })()
  savingPromises.set(id, task)
  return task
}

async function flushAllSaves(): Promise<boolean> {
  for (const timer of saveTimers.values()) window.clearTimeout(timer)
  saveTimers.clear()
  for (const id of [...pendingIDs]) {
    if (!await flushRecord(id)) return false
  }
  if (savingPromises.size) {
    const results = await Promise.all([...savingPromises.values()])
    if (results.some(ok => !ok)) return false
    if (pendingIDs.size) return flushAllSaves()
  }
  return true
}

async function handleCommitText(item: ProjectScriptImage): Promise<void> {
  const id = item.record?.business_id
  if (!id) return
  await flushRecord(id)
}

/** 追加图片时始终使用 inspiration:// 引用；本机上传先走图库的灵感图创建流程。 */
function cloneDocument(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(project.value?.document ?? { type: 'doc', content: [] })) as Record<string, unknown>
}

async function appendInspirationImages(ids: string[]): Promise<void> {
  const current = project.value
  if (!current || !ids.length) return
  const supportsCardDetails = backendSupportsProjectCardDetails(backendHealthState.version)
  const document = cloneDocument()
  const content = Array.isArray(document.content) ? [...document.content] : []
  for (const id of ids) {
    content.push({ type: 'inspirationImage', attrs: { src: `inspiration://${id}`, width: 100, layout: 'original' } })
  }
  document.content = content
  const input: ProjectSaveInput = {
    title: current.title,
    cover_emoji: current.cover_emoji,
    cover_image_key: current.cover_image_key,
    cover_file_name: current.cover_file_name,
    manual_summary: current.manual_summary,
    ai_analysis: current.ai_analysis,
    shooting: projectShootingSavePayload(current.shooting, supportsCardDetails),
    default_read_only: current.default_read_only,
    document_schema_version: 1,
    document,
    revision: current.revision,
  }
  const updated = await api.saveProject(projectID.value, input)
  if (projectID.value && project.value?.business_id === current.business_id) {
    project.value = updated
    const pictures = await loadProjectScriptImages(updated.document, t('scripts.image'))
    items.value = pictures
    await nextTick()
    pager.value?.goToItem(Math.max(0, pictures.length - 1))
  }
}

/**
 * 长按拖动照片后交换正文中的两个图片节点并保存，保留周围段落与附件结构。
 * 角色互换只影响正文顺序，不修改灵感图共享备注；保存成功后按目标位置刷新页码。
 */
async function handleReorderImages(from: number, to: number): Promise<void> {
  if (!editMode.value || reorderingImages.value || addingPhotos.value) return
  if (!await flushAllSaves()) return
  const current = project.value
  const fromItem = items.value[from]
  const toItem = items.value[to]
  if (!current || !fromItem || !toItem || from === to) return
  const document = swapProjectImageNodes(current.document, fromItem.nodePath, toItem.nodePath)
  if (!document) return
  reorderingImages.value = true
  try {
    const supportsCardDetails = backendSupportsProjectCardDetails(backendHealthState.version)
    const input: ProjectSaveInput = {
      title: current.title,
      cover_emoji: current.cover_emoji,
      cover_image_key: current.cover_image_key,
      cover_file_name: current.cover_file_name,
      manual_summary: current.manual_summary,
      ai_analysis: current.ai_analysis,
      shooting: projectShootingSavePayload(current.shooting, supportsCardDetails),
      default_read_only: current.default_read_only,
      document_schema_version: 1,
      document,
      revision: current.revision,
    }
    const updated = await api.saveProject(projectID.value, input)
    if (projectID.value && project.value?.business_id === current.business_id) {
      project.value = updated
      const pictures = await loadProjectScriptImages(updated.document, t('scripts.image'))
      items.value = pictures
      await nextTick()
      pager.value?.goToItem(to)
    }
  } catch {
    ElMessage.error(t('projectPreview.reorderError'))
  } finally {
    reorderingImages.value = false
  }
}

function extOf(name: string): string {
  return name.toLowerCase().split('.').pop() ?? ''
}

async function addFiles(files: File[]): Promise<void> {
  if (!files.length || addingPhotos.value || previewMode.value || !project.value) return
  const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'])
  addingPhotos.value = true
  try {
    const ids: string[] = []
    for (const file of files) {
      if (!imageExtensions.has(extOf(file.name))) {
        ElMessage.error(t('projectPreview.fileTypeError'))
        continue
      }
      if (file.size > maxUploadBytes.value) {
        ElMessage.error(t('projectPreview.fileTooLarge'))
        continue
      }
      const created = await createProjectInspiration(file)
      const template = ensureProjectScriptTemplate(created.data)
      if (template) await api.updateInspiration(created.business_id, template)
      ids.push(created.business_id)
    }
    if (ids.length) await appendInspirationImages(ids)
  } catch {
    ElMessage.error(t('projectPreview.addPhotoError'))
  } finally {
    addingPhotos.value = false
  }
}

async function onFilesSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await addFiles(files)
}

async function runAddFromInspiration(item: InspirationRecord): Promise<boolean> {
  try {
    const template = ensureProjectScriptTemplate(item.data)
    if (template) await api.updateInspiration(item.business_id, template)
    await appendInspirationImages([item.business_id])
    return true
  }
  catch { ElMessage.error(t('projectPreview.addPhotoError')); return false }
}

/** 选择器加号的真实添加入口；成功返回 true，失败或不可编辑返回 false，由选择器决定是否标记与播放飞入。 */
async function addFromInspiration(item: InspirationRecord): Promise<boolean> {
  if (previewMode.value || !project.value) return false
  const run = inspirationAddQueue.then(() => runAddFromInspiration(item))
  inspirationAddQueue = run.catch(() => false)
  return run
}

function handleAddCommand(command: string | number | object): void {
  if (command === 'local') fileInput.value?.click()
  else if (command === 'library') { pickerRestore.value = null; pickerOpen.value = true }
}

/**
 * 只刷新现有图片块的灵感图记录，不重新解析本地 project.document。
 * 这样从灵感详情返回或窗口重新聚焦时能拿到最新备注/锚点，又不会用旧正文覆盖刚切换的拍摄完成标记。
 */
async function refreshScriptItems(): Promise<void> {
  const current = project.value
  if (!current || loading.value) return
  const version = ++refreshVersion.value
  try {
    const ids = [...new Set(items.value.flatMap(item => item.record ? [item.record.business_id] : []))]
    const records = new Map<string, InspirationRecord>()
    await Promise.all(ids.map(async id => {
      try { records.set(id, await api.inspiration(id)) } catch { /* 单张失败保留当前记录 */ }
    }))
    if (version !== refreshVersion.value || project.value?.business_id !== current.business_id) return
    items.value = items.value.map(item => {
      const record = item.record ? records.get(item.record.business_id) : undefined
      return record ? { ...item, record } : item
    })
  } catch { /* 保留当前内容，下次聚焦或进入页面时重试 */ }
}

function scheduleFocusRefresh(): void {
  if (focusTimer) window.clearTimeout(focusTimer)
  focusTimer = window.setTimeout(() => {
    focusTimer = undefined
    if (document.visibilityState !== 'visible' || pendingIDs.size || savingPromises.size) return
    void refreshScriptItems()
  }, 180)
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') scheduleFocusRefresh()
}

watch(projectID, () => { void loadProject() }, { immediate: true })
watch(editMode, () => { previewIndex.value = null })
watch(pickerOpen, open => { if (!open) pickerRestore.value = null })

onMounted(() => {
  window.addEventListener('focus', scheduleFocusRefresh)
  document.addEventListener('visibilitychange', onVisibilityChange)
  void projectUploadLimit().then(limit => { maxUploadBytes.value = limit }).catch(() => { /* 保留默认上限 */ })
  // 从选择器进入灵感图详情后返回：重新打开选择器并恢复离开时的筛选、页码、计数与滚动位置。
  // 历史状态可能在挂载后的下一个任务才完整，因此延迟读取并短暂重试。
  restoreInspirationPickerAfterMount(restore => { pickerRestore.value = restore; pickerOpen.value = true })
})
onBeforeRouteLeave(async () => await flushAllSaves())
onBeforeUnmount(() => {
  requestVersion.value += 1
  refreshVersion.value += 1
  window.removeEventListener('focus', scheduleFocusRefresh)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (focusTimer) window.clearTimeout(focusTimer)
  if (heartTimer) window.clearTimeout(heartTimer)
  for (const timer of saveTimers.values()) window.clearTimeout(timer)
  saveTimers.clear()
})
</script>

<template>
  <div class="project-preview-page">
    <main id="main-content" class="project-preview-shell">
      <header class="project-preview-topbar">
        <button type="button" class="project-preview-back" @click="goBack">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
          <span>{{ t('projectPreview.back') }}</span>
        </button>
        <h1 v-if="project" class="project-preview-topbar-title">{{ project.title || t('projectPreview.titleFallback') }}</h1>
        <div v-if="project" class="project-preview-actions">
          <button type="button" class="project-preview-action" @click="togglePreviewMode">
            <el-icon aria-hidden="true"><EditPen v-if="previewMode" /><View v-else /></el-icon>
            <span>{{ previewMode ? t('projectPreview.edit') : t('projectPreview.preview') }}</span>
          </button>
          <button v-if="editMode" type="button" class="project-preview-action" @click="openNoteEditor">
            <el-icon aria-hidden="true"><Notebook /></el-icon>
            <span>{{ t('projectPreview.noteEditor') }}</span>
          </button>
        </div>
      </header>

      <section v-if="loading" class="project-preview-state" role="status">
        <span class="loading-dot" aria-hidden="true" />
        <p>{{ t('projectPreview.loading') }}</p>
      </section>
      <section v-else-if="error" class="project-preview-state" role="alert">
        <p>{{ error }}</p>
        <el-button @click="loadProject">{{ t('projectPreview.retry') }}</el-button>
      </section>

      <template v-else-if="project">
        <p v-if="projectMeta" class="project-preview-meta"><el-icon aria-hidden="true"><Calendar /></el-icon>{{ projectMeta }}</p>

        <div class="project-preview-toolbar" :aria-label="t('projectPreview.photos')">
          <span class="project-preview-photo-count">{{ t('projectPreview.photoCount', { count: items.length }) }}</span>
          <span class="project-preview-page-indicator" role="status" aria-live="polite">{{ t('projectPreview.pageIndicator', { current: scriptPage, total: scriptPageCount }) }}</span>
        </div>

        <ProjectScriptPager
          v-if="items.length"
          ref="pager"
          :key="projectID"
          :items="items"
          :project-id="projectID"
          :edit-mode="editMode"
          :override-completed="Boolean(project.shot_override)"
          :completion-busy-index="completionBusyIndex"
          :reorder-busy="reorderingImages"
          @open-image="handleOpenImage"
          @toggle-completion="toggleCompletion"
          @update-note="handleNoteUpdate"
          @update-anchor="handleAnchorUpdate"
          @commit-text="handleCommitText"
          @reorder="handleReorderImages"
          @page-change="handlePageChange"
        />
        <section v-else class="project-preview-empty">
          <el-icon aria-hidden="true"><Picture /></el-icon>
          <strong>{{ t('projectPreview.emptyTitle') }}</strong>
          <p>{{ editMode ? t('projectPreview.emptyHint') : t('projectPreview.emptyHintPreview') }}</p>
        </section>
      </template>
    </main>
    <div v-if="project && editMode" class="project-preview-add-fab">
      <el-dropdown trigger="click" placement="top-end" :disabled="addingPhotos" @command="handleAddCommand">
        <button
          type="button"
          class="project-preview-add"
          :disabled="addingPhotos"
          :aria-label="t('projectPreview.addPhotos')"
          :title="t('projectPreview.addPhotos')"
        >
          <el-icon v-if="!addingPhotos" aria-hidden="true"><Plus /></el-icon>
          <span v-else class="loading-dot" aria-hidden="true"></span>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="local"><el-icon><Upload /></el-icon>{{ t('projectPreview.addLocal') }}</el-dropdown-item>
            <el-dropdown-item command="library"><el-icon><Picture /></el-icon>{{ t('projectPreview.addLibrary') }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <input
        ref="fileInput"
        class="project-preview-file-input"
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.gif,.heic,.heif,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
        tabindex="-1"
        aria-hidden="true"
        @change="onFilesSelected"
      />
      <span v-if="addingPhotos" class="sr-only" role="status">{{ t('projectPreview.addingPhotos') }}</span>
    </div>
    <ProjectInspirationPicker v-model="pickerOpen" :add="addFromInspiration" :existing-ids="pickerExistingIds" :restore="pickerRestore" />
    <HeartBurst :visible="heartVisible" :message="t('scripts.photoCompleted')" />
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
  display: flex;
  flex-direction: column;
  height: 100dvh;
  min-height: 420px;
  overflow: hidden;
  touch-action: pan-y;
  padding-bottom: max(10px, env(safe-area-inset-bottom));
  background: var(--page-gradient);
}
.project-preview-shell {
  width: min(calc(100% - 24px), 880px);
  margin: 0 auto;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
}
.project-preview-topbar {
  position: relative;
  z-index: 20;
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  padding-top: env(safe-area-inset-top);
  border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--surface) 91%, transparent);
  -webkit-backdrop-filter: blur(22px) saturate(145%);
  backdrop-filter: blur(22px) saturate(145%);
}
.project-preview-back {
  display: inline-flex;
  min-height: 40px;
  align-items: center;
  gap: 4px;
  padding: 0 6px 0 0;
  justify-self: start;
  border: 0;
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
}
.project-preview-topbar-title {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -.02em;
  line-height: 1.3;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.project-preview-back:focus-visible,
.project-preview-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 10px; }
.project-preview-actions { display: flex; align-items: center; gap: 4px; min-width: 0; justify-self: end; }
.project-preview-action {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  gap: 5px;
  padding: 0 6px;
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
.project-preview-state { display: grid; flex: 1 1 0; place-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.project-preview-state p { margin: 0; }
.project-preview-meta { display: flex; flex: 0 0 auto; align-items: center; gap: 5px; margin: 0; padding: 7px 2px 1px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.project-preview-meta .el-icon { flex: 0 0 auto; font-size: 13px; }
.project-preview-toolbar { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 10px; min-height: 30px; padding: 3px 2px 4px; border-top: 1px solid color-mix(in srgb, var(--line) 70%, transparent); }
.project-preview-photo-count { color: var(--ink-soft); font-size: 12px; font-weight: 500; white-space: nowrap; }
.project-preview-page-indicator { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.project-preview-add-fab { position: fixed; z-index: 50; right: calc((100vw - min(100vw - 24px, 880px)) / 2 + 18px); bottom: calc(18px + env(safe-area-inset-bottom)); display: grid; place-items: center; }
.project-preview-add {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 24px;
  cursor: pointer;
  box-shadow: 0 10px 24px color-mix(in srgb, var(--accent) 34%, transparent), 0 2px 6px rgb(20 24 40 / 14%);
  transition: transform .16s ease, background-color .16s ease;
}
.project-preview-add:hover { background: var(--accent-hover); transform: translateY(-1px); }
.project-preview-add:active { transform: scale(.96); }
.project-preview-add:disabled { opacity: .65; cursor: wait; transform: none; }
.project-preview-add .loading-dot { display: block; background: var(--accent-ink); }
.project-preview-add:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 50%, transparent); outline-offset: 3px; }
.project-preview-file-input { position: absolute; width: 1px; height: 1px; overflow: hidden; opacity: 0; pointer-events: none; }
.project-preview-empty { display: grid; flex: 1 1 0; justify-items: center; align-content: center; gap: 7px; min-height: 0; padding: 24px 16px; color: var(--muted); text-align: center; }
.project-preview-empty .el-icon { color: var(--accent); font-size: 32px; }
.project-preview-empty strong { color: var(--ink); font-size: 15px; font-weight: 500; }
.project-preview-empty p { margin: 0; font-size: 12px; line-height: 1.55; }
@media (max-width: 560px) {
  .project-preview-topbar { gap: 4px; min-height: 44px; }
  .project-preview-back { font-size: 12px; padding-right: 2px; }
  .project-preview-topbar-title { font-size: 13px; }
  .project-preview-actions { gap: 0; }
  .project-preview-action { min-height: 34px; padding: 0 4px; font-size: 11px; }
  .project-preview-action .el-icon { font-size: 16px; }
  .project-preview-meta { padding: 6px 2px 0; font-size: 11px; }
  .project-preview-toolbar { min-height: 28px; padding: 2px 2px 4px; }
}
</style>
