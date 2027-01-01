<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, shallowReactive, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { ElMessage } from 'element-plus'
import { ArrowLeft, Document, MagicStick } from '@element-plus/icons-vue'
import ProjectDocumentEditor from '../projects/views/ProjectDocumentEditor.vue'
import ProjectAudioRecorder from '../projects/views/ProjectAudioRecorder.vue'
import ProjectShootingFields from '../projects/views/ProjectShootingFields.vue'
import ProjectWorkflowPanel from '../projects/views/ProjectWorkflowPanel.vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../stores/auth'
import { gallerySnapshot } from '../context-menu/galleryNavigation'
import ProjectCoverImage from '../components/ProjectCoverImage.vue'
import ProjectInspirationPicker from '../projects/views/ProjectInspirationPicker.vue'
import { api, getSessionInfo } from '../api/client'
import { addUploadPlaceholders, hasUploadPlaceholder, removeUploadPlaceholder, replaceUploadPlaceholder } from '../projects/uploadPlaceholders'
import { ApiError, type InspirationRecord, type ProjectRecord, type ProjectSaveInput, type ProjectShooting } from '../api/types'
import { createProjectInspiration } from '../projects/createProjectInspiration'
import { backendHealthState } from '../backendHealth'
import { backendSupportsProjectCardDetails, projectShootingSavePayload } from '../projects/projectBackendCompatibility'
import { fallbackProjectUploadLimit, projectUploadLimit } from '../projects/projectUploadLimit'
import { shootingTimeLabel } from '../projects/workflowPresentation'
import type { ProjectAudioRecording } from '../projects/audioRecording'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const { t, locale } = useI18n({ useScope: 'global' })
const projectID = computed(() => String(route.params.id || ''))
const project = ref<ProjectRecord | null>(null)
const title = ref('')
const manualSummary = ref('')
const aiAnalysis = ref('')
const shooting = ref<ProjectShooting>({ start_at: null, end_at: null, location: '', person: '', kind: '', content: '', location_lat: null, location_lng: null })
const workflowBusy = ref(false)
const shootingError = ref('')
const workflowInputFocused = ref(false)
/** 与列表页一致，旧后端只提交其认识的传统拍摄字段，避免新增字段被拒绝。 */
const supportsProjectCardDetails = computed(() => backendSupportsProjectCardDetails(backendHealthState.version))
const projectHeaderMeta = computed(() => {
  const source = project.value?.shooting
  if (!source) return ''
  return [
    (source.content ?? '').trim(),
    shootingTimeLabel(source, locale.value),
    source.location.trim(),
    source.person.trim(),
    source.kind ? t(`projects.shooting.${source.kind}`) : '',
  ].filter(Boolean).join(' · ')
})
/** 手机端编辑拍摄字段或复盘时隐藏正文格式工具栏，避免将格式命令作用于另一个编辑区域。 */
function trackEditorFocus(event: FocusEvent) {
  workflowInputFocused.value = event.target instanceof HTMLElement && !event.target.closest('.project-document-editor')
}
const coverEmoji = ref('')
const coverImageKey = ref('')
const coverFileName = ref('')
const loading = ref(true)
const loadFailed = ref(false)
const savingState = ref<'saved' | 'unsaved' | 'saving' | 'error'>('saved')
const pickerOpen = ref(false)
const documentIncompatible = ref(false)
const readOnly = ref(false)
const mediaInput = ref<HTMLInputElement | null>(null)
const attachmentInput = ref<HTMLInputElement | null>(null)
const maxUploadBytes = ref(fallbackProjectUploadLimit)
let saveTimer: number | undefined
let changeVersion = 0
let saveFlight: Promise<boolean> | null = null
let hydrating = true
const uploadingAttachments = ref(0)
const recorderOpen = ref(false)
const recordingUploading = ref(false)

// 仅在加载项目时更新初始正文，保存响应不能覆盖请求期间产生的新编辑。
const initialDocument = shallowRef<Record<string, unknown>>({ type: 'doc', content: [{ type: 'paragraph' }] })
const editor = shallowRef<Editor>()

/** 编辑器实例由开源组件创建；接入页面唯一的保存管线，正文由组件按初始 JSON 恢复。 */
function editorReady(instance: Editor) {
  editor.value = instance
}

function saveInput(): ProjectSaveInput {
  const supportsCardDetails = supportsProjectCardDetails.value
  return {
    default_read_only: route.query.from === 'gallery' && readOnly.value && !modeChanged ? project.value?.default_read_only : readOnly.value, title: title.value.trim(), cover_emoji: coverEmoji.value, cover_image_key: coverImageKey.value,
    cover_file_name: coverFileName.value, manual_summary: manualSummary.value, ai_analysis: aiAnalysis.value,
    shooting: projectShootingSavePayload(shooting.value, supportsCardDetails),
    ...(supportsCardDetails ? { shooting_schema_version: 2 } : {}),
    document_schema_version: 1,
    document: editor.value?.getJSON() ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    revision: project.value?.revision ?? 1,
  }
}

/** 标题、封面和正文作为同一版本化快照延迟保存；并发编辑时由服务端 revision 拒绝旧快照。 */
function scheduleSave() {
  if (hydrating || !project.value || documentIncompatible.value) return
  changeVersion += 1
  savingState.value = 'unsaved'
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => { void saveNow() }, 750)
}

async function saveNow(): Promise<boolean> {
  if (!project.value || !editor.value || documentIncompatible.value) return false
  if (saveFlight) return saveFlight
  if (saveTimer) { window.clearTimeout(saveTimer); saveTimer = undefined }
  const version = changeVersion
  savingState.value = 'saving'
  saveFlight = (async () => {
    try {
      const updated = await api.saveProject(projectID.value, saveInput())
      project.value = updated
      savingState.value = version === changeVersion ? 'saved' : 'unsaved'
      if (version !== changeVersion) { if (saveTimer) window.clearTimeout(saveTimer); saveTimer = window.setTimeout(() => { void saveNow() }, 100) }
      return true
    } catch (error) {
      savingState.value = 'error'
      if (error instanceof ApiError && String(error.details?.field ?? '').startsWith('shooting')) shootingError.value = t('projects.shooting.invalid')
      ElMessage.error(t('projects.saveError'))
      return false
    } finally { saveFlight = null }
  })()
  return saveFlight
}

/** 加载单条项目后恢复版本号、标题和 Tiptap 文档；文件资源仍由自定义节点异步读取。 */
async function loadProject() {
  loading.value = true
  loadFailed.value = false
  documentIncompatible.value = false
  editor.value = undefined
  hydrating = true
  try {
    const result = await api.project(projectID.value)
    project.value = result
    initialDocument.value = result.document
    readOnly.value = route.query.from === 'gallery' && route.query.mode === 'read' ? true : result.default_read_only ?? false
    title.value = result.title
    manualSummary.value = result.manual_summary ?? ''
    aiAnalysis.value = result.ai_analysis ?? ''
    shooting.value = result.shooting ? { ...result.shooting } : { start_at: null, end_at: null, location: '', person: '', kind: '', content: '', location_lat: null, location_lng: null }
    coverEmoji.value = result.cover_emoji
    coverImageKey.value = result.cover_image_key
    coverFileName.value = result.cover_file_name
    savingState.value = 'saved'
  } catch { loadFailed.value = true }
  finally { hydrating = false; loading.value = false }
}

async function loadUploadLimit() {
  maxUploadBytes.value = await projectUploadLimit()
}

/** 有效图库来源使用历史返回；从精简项目页进入时回到项目页，直达时回落策划列表。 */
function goBack() {
  if (route.query.from === 'preview') {
    if (history.state.back === `/projects/${projectID.value}`) router.back()
    else void router.replace({ name: 'project-preview', params: { id: projectID.value } })
    return
  }
  const scope = `${auth.sessionID}:${auth.orgid}:${auth.sessionVersion}:${auth.user?.business_id ?? ''}`
  const saved = gallerySnapshot(scope, String(route.query.returnKey || ''))
  if (route.query.from === 'gallery' && saved && history.state.back === '/inspirations' && history.state.position === saved.position + 1) router.back()
  else void router.push('/projects')
}
/** 临时阅读不保存模式；用户主动切换后才持久化，并继续使用修订号保护。 */
let modeChanged = false
/** 脚本浏览为只读独立页；离开编辑页前仍由路由守卫排空自动保存。 */
function openScripts() {
  void router.push({ name: 'scripts', query: { project: projectID.value } })
}

function switchMode() {
  modeChanged = true
  readOnly.value = !readOnly.value
  scheduleSave()
}

/** 从项目正文进入附属拍摄策划页；离开前由路由守卫排空自动保存。 */
function openShootPlan() { void router.push(`/projects/${encodeURIComponent(projectID.value)}/shoot-plan`) }
/** 选择器加号把灵感图引用插入正文；编辑器未就绪时返回 false，避免选择器误标记已添加。 */
function insertInspiration(item: InspirationRecord): boolean {
  if (!editor.value) return false
  collapseResourceSelection()
  editor.value.chain().focus().insertContent({ type: 'inspirationImage', attrs: { src: `inspiration://${item.business_id}`, width: 100 / 3, layout: 'small' } }).run()
  return true
}

/** 资源节点被选中时先把选区收到节点之后，避免插入录音或新图片时替换掉已选中的原图片。 */
function collapseResourceSelection(): void {
  const current = editor.value
  if (!current) return
  const selection = current.state.selection
  if (selection instanceof NodeSelection) current.commands.setTextSelection(selection.to)
}

/**
 * 录音先通过受控文件接口登记归属，再作为正文附件插入并保存。
 * 返回 false 时录音对话框保留当前录音供重试；插入完成后即使自动保存稍后重试也不重复插入。
 */
async function insertRecording(recording: ProjectAudioRecording): Promise<boolean> {
  if (!editor.value) return false
  if (!recording.blob.size) { ElMessage.error(t('projects.audioRecorder.empty')); return false }
  if (recording.blob.size > maxUploadBytes.value) { ElMessage.error(t('projects.audioRecorder.tooLarge')); return false }
  recordingUploading.value = true
  try {
    const uploaded = await api.upload(recording.blob, recording.fileName)
    if (!editor.value) return false
    collapseResourceSelection()
    editor.value.chain().focus().insertContent({
      type: 'projectAttachment',
      attrs: {
        storekey: uploaded.storekey, fileName: recording.fileName, contentType: recording.contentType,
        fileSize: recording.blob.size, width: 100, layout: 'original', durationMs: recording.durationMs,
      },
    }).run()
    await saveNow()
    ElMessage.success(t('projects.audioRecorder.saved'))
    return true
  } catch {
    ElMessage.error(t('projects.audioRecorder.uploadFailed'))
    return false
  } finally { recordingUploading.value = false }
}

function extOf(name: string) { return name.toLowerCase().split('.').pop() ?? '' }
const supportedExtensions = new Set(['gif', 'mp4', 'webm', 'ogv', 'pdf', 'doc', 'docx', 'xls', 'xlsx'])
const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'])

/** 常见静态图片沿用灵感图压缩、元数据和引用流程；视频、GIF、Office、PDF 保持原文件作为附件。 */
async function uploadFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await importFiles(files)
}

type UploadStage = 'queued' | 'preparing' | 'original' | 'file' | 'processing' | 'working' | 'creating' | 'sending' | 'waiting' | 'failed'
type UploadJob = {
  id: string; file: File; scope: string; projectID: string; element: HTMLElement; status: HTMLElement
  progress: HTMLProgressElement; retry: HTMLButtonElement; remove: HTMLButtonElement; previewURL: string
  stage: UploadStage; busy: boolean; done: Promise<void>; complete: () => void
}
const uploadJobs = shallowReactive(new Map<string, UploadJob>())
/** 将账户和空间代次绑定到整条异步上传链，不能把旧文件重试到新空间。 */
function uploadScope(): string {
  const info = getSessionInfo()
  return info ? `${info.session_id}:${info.orgid}:${info.session_version}` : ''
}
function checkUploadScope(job: UploadJob) {
  if (!job.scope || uploadScope() !== job.scope || projectID.value !== job.projectID) throw new Error('space_changed')
}
function discardUpload(job: UploadJob) {
  if (job.busy) return
  uploadJobs.delete(job.id)
  job.complete()
  if (editor.value) removeUploadPlaceholder(editor.value, job.id)
  if (job.previewURL) URL.revokeObjectURL(job.previewURL)
}
/** 状态和进度属于临时 UI，不写入策划 JSON；百分比仅表示当前上传请求已发送的字节。 */
function setUploadStage(job: UploadJob, stage: UploadStage) {
  job.stage = stage
  job.status.textContent = t(`projects.uploadStage.${stage}`)
  job.progress.hidden = stage !== 'original' && stage !== 'working' && stage !== 'file'
  job.progress.removeAttribute('value')
  job.retry.hidden = stage !== 'failed'
  job.remove.hidden = stage !== 'failed'
}
function createUploadJob(file: File): UploadJob {
  const element = document.createElement('div'); element.className = 'project-upload-placeholder'; element.contentEditable = 'false'
  const previewURL = /^image\/(png|jpeg|webp|gif)$/.test(file.type) ? URL.createObjectURL(file) : ''
  if (previewURL) { const img = document.createElement('img'); img.src = previewURL; img.alt = ''; element.append(img) }
  const content = document.createElement('div'); content.className = 'project-upload-content'
  const name = document.createElement('strong'); name.className = 'project-upload-name'; name.textContent = file.name
  const status = document.createElement('span'); status.className = 'project-upload-status'; status.setAttribute('role', 'status')
  const progress = document.createElement('progress'); progress.className = 'project-upload-progress'; progress.max = 100; progress.setAttribute('aria-label', t('projects.uploadProgress'))
  const actions = document.createElement('div'); actions.className = 'project-upload-actions'
  const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = t('common.retry')
  const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = t('projects.removeBlock')
  actions.append(retry, remove); content.append(name, status, progress, actions); element.append(content)
  let complete = () => {}
  const done = new Promise<void>(resolve => { complete = resolve })
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const job: UploadJob = { id, file, scope: uploadScope(), projectID: projectID.value, element, status, progress, retry, remove, previewURL, stage: 'queued', busy: false, done, complete }
  retry.addEventListener('click', () => { void runUpload(job) })
  remove.addEventListener('click', () => discardUpload(job))
  setUploadStage(job, 'queued')
  return job
}
/** 逐文件执行原有上传链，完成时仅替换对应占位块；失败保留文件供用户重试或移除。 */
async function runUpload(job: UploadJob) {
  if (job.busy || !uploadJobs.has(job.id)) return
  job.busy = true; uploadingAttachments.value += 1
  try {
    checkUploadScope(job)
    const extension = extOf(job.file.name)
    const report = (loaded: number, total: number) => {
      if (total > 0) { const value = Math.min(100, Math.floor(loaded * 100 / total)); job.progress.value = value; job.stage = value === 100 ? 'waiting' : 'sending'; job.status.textContent = value === 100 ? t('projects.uploadStage.waiting') : `${t('projects.uploadStage.sending')} ${value}%` }
    }
    let content: { type: string; attrs: Record<string, unknown> }
    if (imageExtensions.has(extension)) {
      const inspiration = await createProjectInspiration(job.file, { stage: stage => setUploadStage(job, stage), progress: report, checkScope: () => checkUploadScope(job) })
      checkUploadScope(job)
      content = { type: 'inspirationImage', attrs: { src: `inspiration://${inspiration.business_id}`, width: 100 / 3, layout: 'small' } }
    } else {
      setUploadStage(job, 'file')
      const uploaded = await api.uploadWithProgress(job.file, job.file.name, report)
      checkUploadScope(job)
      content = { type: 'projectAttachment', attrs: { storekey: uploaded.storekey, fileName: job.file.name, contentType: job.file.type || mimeByExtension[extension] || 'application/octet-stream', fileSize: job.file.size, width: 100, layout: 'original' } }
    }
    if (!uploadJobs.has(job.id)) return
    if (!editor.value || !replaceUploadPlaceholder(editor.value, job.id, content)) throw new Error('placeholder_missing')
    uploadJobs.delete(job.id)
    job.complete()
    if (job.previewURL) URL.revokeObjectURL(job.previewURL)
    // 附件预览依赖项目关联关系，插入后及时保存正文快照。
    if (content.type === 'projectAttachment') await saveNow()
  } catch {
    if (uploadJobs.has(job.id) && editor.value && hasUploadPlaceholder(editor.value, job.id)) setUploadStage(job, 'failed')
    else { uploadJobs.delete(job.id); job.complete(); if (job.previewURL) URL.revokeObjectURL(job.previewURL) }
  }
  finally { job.busy = false; uploadingAttachments.value -= 1 }
}

/** 所有有效文件立即产生各自的占位块，随后依次上传，保持粘贴顺序。 */
async function importFiles(files: File[]) {
  if (!editor.value || readOnly.value) return
  const jobs: UploadJob[] = []
  for (const source of files) {
    const suffix = clipboardImageExtensions[source.type]
    const file = !imageExtensions.has(extOf(source.name)) && !supportedExtensions.has(extOf(source.name)) && suffix && (!source.name || !source.name.includes('.'))
      ? new File([source], `${source.name || 'clipboard'}.${suffix}`, { type: source.type, lastModified: source.lastModified }) : source
    const extension = extOf(file.name)
    if (!imageExtensions.has(extension) && !supportedExtensions.has(extension)) { ElMessage.error(t('projects.fileTypeError')); continue }
    if (file.size > maxUploadBytes.value) { ElMessage.error(t('projects.fileTooLarge')); continue }
    const job = createUploadJob(file); uploadJobs.set(job.id, job); jobs.push(job)
  }
  if (!jobs.length) return
  addUploadPlaceholders(editor.value, jobs.map(job => ({ id: job.id, element: job.element, onDiscard: () => {
    // 编辑正文删除占位位置时，释放内存并阻止迟到结果重新插入。
    if (!uploadJobs.has(job.id)) return
    uploadJobs.delete(job.id); job.complete(); if (job.previewURL) URL.revokeObjectURL(job.previewURL)
  } })))
  for (const job of jobs) { await runUpload(job); await job.done }
}

const clipboardImageExtensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif' }

const mimeByExtension: Record<string, string> = {
  gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

const saveLabel = computed(() => ({ saved: t('projects.saved'), saving: t('projects.saving'), unsaved: t('projects.unsaved'), error: t('projects.saveError') })[savingState.value])

// 上传块不进入 Vue 模板，切换语言时同步刷新其可见文案。
watch(locale, () => {
  for (const job of uploadJobs.values()) {
    job.retry.textContent = t('common.retry'); job.remove.textContent = t('projects.removeBlock')
    job.progress.setAttribute('aria-label', t('projects.uploadProgress'))
    job.status.textContent = job.stage === 'sending' ? `${t('projects.uploadStage.sending')} ${job.progress.value}%` : t(`projects.uploadStage.${job.stage}`)
  }
})

// 同步观察使加载期间的标题赋值仍受 hydrating 保护，打开旧文档不会触发无意义保存。
watch([title, manualSummary, aiAnalysis, shooting], () => scheduleSave(), { flush: 'sync' })
watch(shooting, () => { shootingError.value = '' })
watch(projectID, () => { if (projectID.value) void loadProject() })
function warnPendingUploads(event: BeforeUnloadEvent) { if (uploadJobs.size || recordingUploading.value || savingState.value !== 'saved') { event.preventDefault(); event.returnValue = '' } }
onMounted(() => { window.addEventListener('beforeunload', warnPendingUploads); void loadProject(); void loadUploadLimit() })
onBeforeUnmount(() => { window.removeEventListener('beforeunload', warnPendingUploads); if (saveTimer) window.clearTimeout(saveTimer); for (const job of uploadJobs.values()) { job.complete(); if (job.previewURL) URL.revokeObjectURL(job.previewURL) }
  uploadJobs.clear() })
/** 副作用操作复用离页前相同的排空逻辑，确保采用最后一份已保存快照而非中途修订。 */
async function flushPendingSaves(): Promise<boolean> {
  if (uploadingAttachments.value > 0 || uploadJobs.size > 0 || recordingUploading.value || loading.value) {
    ElMessage.warning(t(recordingUploading.value ? 'projects.audioRecorder.uploading' : 'projects.uploadPendingLeave'))
    return false
  }
  while (saveTimer || savingState.value === 'unsaved' || savingState.value === 'saving' || savingState.value === 'error') {
    if (saveFlight) await saveFlight
    else if (!await saveNow()) return false
    if (savingState.value === 'error') return false
  }
  return true
}
onBeforeRouteLeave(async () => {
  // 整条导入链包括解码与多次上传，不能只等待单个 HTTP 请求。
  if (documentIncompatible.value) return true
  if (workflowBusy.value) { ElMessage.info(t('projects.workflow.busy')); return false }
  return flushPendingSaves()
})
</script>

<template>
  <main id="main-content" class="project-editor-main" :class="{ 'is-loading': loading, 'workflow-input-focused': workflowInputFocused }" @focusin="trackEditorFocus">
    <div v-if="loading" class="project-editor-state">{{ t('common.loading') }}</div>
    <div v-else-if="loadFailed || !project" class="project-editor-state project-editor-error"><p>{{ t('projects.loadError') }}</p><el-button @click="loadProject">{{ t('common.retry') }}</el-button></div>
    <template v-else>
      <header class="project-editor-header">
        <el-button class="project-back" text :icon="ArrowLeft" @click="goBack">{{ t(route.query.from === 'gallery' ? 'projects.backToGallery' : route.query.from === 'preview' ? 'projects.backToProject' : 'projects.back') }}</el-button>
        <div class="project-title-area">
          <ProjectCoverImage :storekey="coverImageKey" :emoji="coverEmoji" :label="title" />
          <div class="project-title-copy"><el-input v-model="title" :disabled="documentIncompatible || readOnly" class="project-title-input" maxlength="120" :placeholder="t('projects.editorTitlePlaceholder')" /><small v-if="projectHeaderMeta">{{ projectHeaderMeta }}</small></div>
        </div>
        <el-button class="project-script-button" :icon="Document" @click="openScripts">{{ t('common.scriptBrowser') }}</el-button>
        <el-button class="project-plan-button" :icon="MagicStick" :disabled="documentIncompatible" @click="openShootPlan">{{ t('projects.shootPlan') }}</el-button>
        <el-button class="project-mode-button" :disabled="documentIncompatible || uploadingAttachments > 0 || uploadJobs.size > 0 || recordingUploading" @click="switchMode">{{ readOnly ? t('projects.switchToEdit') : t('projects.switchToRead') }}</el-button>
        <span class="project-save-status" :class="`is-${savingState}`" role="status">{{ saveLabel }}</span>
        <span class="project-execution-status" :class="`status-${project.status}`">{{ t(`projects.status.${project.status}`) }}</span>
      </header>

      <ProjectDocumentEditor
        :key="projectID"
        :document="initialDocument"
        :read-only="readOnly"
        @ready="editorReady"
        @incompatible="documentIncompatible = true"
        @change="scheduleSave"
        @insert-inspiration="pickerOpen = true"
        @upload-attachment="attachmentInput?.click()"
        @upload-media="mediaInput?.click()"
        @record-audio="recorderOpen = true"
        @paste-files="importFiles"
      />
      <ProjectShootingFields v-model="shooting" :read-only="readOnly || documentIncompatible" :error="shootingError" :supports-card-details="supportsProjectCardDetails" />
      <ProjectWorkflowPanel :source="project" v-model:summary="manualSummary" v-model:analysis="aiAnalysis" :read-only="readOnly || documentIncompatible" :saving="savingState !== 'saved'" :flush="flushPendingSaves" @busy="workflowBusy = $event" @open-inspiration="pickerOpen = true" @open-media="mediaInput?.click()" />
      <input ref="mediaInput" class="hidden-file-input" type="file" multiple accept="image/*,video/*" @change="uploadFiles" />
      <input ref="attachmentInput" class="hidden-file-input" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx" @change="uploadFiles" />
    </template>
  </main>
  <ProjectInspirationPicker v-model="pickerOpen" :add="insertInspiration" />
  <ProjectAudioRecorder v-model="recorderOpen" :upload="insertRecording" />
</template>

<style scoped>
/* 界面表面与控件使用全局主题令牌；图片、文档和用户自选封面颜色保持原数据。 */
.project-editor-main { width: min(calc(100vw - 310px), 1120px); min-height: 100svh; margin-left: calc(228px + max(0px, (100vw - 1348px) / 2)); padding: 24px 0 92px; }
.project-editor-main.is-loading { display: grid; place-items: center; }
.project-editor-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.project-back { flex: 0 0 auto; padding-left: 0; color: var(--muted); }
.project-title-area { display: flex; min-width: 0; flex: 1; align-items: center; gap: 12px; }
.project-title-copy { display: grid; min-width: 0; flex: 1; gap: 1px; }
.project-title-copy > small { overflow: hidden; color: var(--muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.project-title-area :deep(.project-cover-image) { width: 48px; height: 48px; flex-basis: 48px; font-size: 26px; }
.project-title-input :deep(.el-input__wrapper) { padding: 0; background: transparent; box-shadow: none; }
.project-title-input :deep(input) { height: 44px; color: var(--ink); font-size: clamp(20px, 3vw, 28px); font-weight: 600; }
.project-save-status { flex: 0 0 auto; color: var(--muted); font-size: 12px; }
.project-save-status.is-error { color: var(--danger); }
.project-save-status.is-saved { color: var(--success); }
.project-execution-status { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--muted); }
.project-execution-status::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status-executed { color: var(--danger); }
.status-completed { color: var(--success); }
.hidden-file-input { display: none; }
.project-editor-state { display: grid; min-height: 60vh; justify-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.project-editor-error { color: var(--danger); }
@media (max-width: 768px) {
  .project-editor-main.workflow-input-focused :deep(.project-note-toolbar) { visibility: hidden; pointer-events: none; }
  .project-app-header { display: none; }
  .project-editor-main { width: 100%; margin: 0; padding: 16px 12px calc(96px + env(safe-area-inset-bottom)); }
  .project-editor-header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; margin-bottom: 16px; }
  .project-back { order: 0; grid-area: 1 / 1 / 2 / 4; width: 100%; justify-content: flex-start; font-size: 12px; }
  .project-title-area { order: 0; grid-area: 2 / 1 / 3 / 4; }
  .project-editor-header > .project-plan-button { grid-area: 3 / 1 / 4 / 2; }
  .project-editor-header > .project-script-button { grid-area: 3 / 2 / 4 / 3; }
  .project-editor-header > .project-mode-button { grid-area: 4 / 1 / 5 / 3; }
  .project-execution-status { grid-area: 4 / 3 / 5 / 4; align-self: center; justify-self: end; }
  .project-title-area :deep(.project-cover-image) { width: 38px; height: 38px; flex-basis: 38px; font-size: 22px; }
  .project-title-input :deep(input) { height: 38px; font-size: 20px; }
  .project-save-status { order: 0; grid-area: 3 / 3 / 4 / 4; margin-left: auto; font-size: 12px; }
}
</style>
