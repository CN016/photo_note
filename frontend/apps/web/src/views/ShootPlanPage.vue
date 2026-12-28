<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Camera, CopyDocument, Delete, Download, Link, MagicStick, Plus, Refresh } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'
import { ApiError, type InspirationRecord, type ShootPlanContent, type ShootPlanQuestionnaire, type ShootPlanRecord, type ShootPlanReference, type ShootPlanTag, type ShootPlanTagCategory } from '../api/types'
import ProjectInspirationPicker from '../projects/views/ProjectInspirationPicker.vue'
import InspirationPickerImage from '../projects/views/InspirationPickerImage.vue'
import { restoreInspirationPickerAfterMount, type InspirationPickerRestore } from '../projects/inspirationPickerRestore'
import { shootingTimeLabel } from '../projects/workflowPresentation'
import { emptyShootPlanContent, emptyShootPlanQuestionnaire, normalizeShootPlanContent, normalizeShootPlanQuestionnaire, SHOOT_PLAN_FOCUS_PRESETS, SHOOT_PLAN_SHOT_KEYS, SHOOT_PLAN_STYLES, shootPlanShotTotal, type ShootPlanShotKey } from '../shoot-plan/questionnaire'
import { blobToDataUrl, buildShootPlanHtml, type ShootPlanExportImage } from '../shoot-plan/export'

const { t, locale } = useI18n({ useScope: 'global' })
const route = useRoute()
const router = useRouter()
const projectID = computed(() => String(route.params.id || ''))
const record = ref<ShootPlanRecord | null>(null)
const questionnaire = ref<ShootPlanQuestionnaire>(emptyShootPlanQuestionnaire())
const plan = ref<ShootPlanContent>(emptyShootPlanContent())
const tags = ref<ShootPlanTag[]>([])
const references = ref<ShootPlanReference[]>([])
const loading = ref(true)
const loadFailed = ref(false)
const generating = ref(false)
const exporting = ref(false)
const shareBusy = ref(false)
const savingState = ref<'saved' | 'saving' | 'unsaved' | 'error'>('saved')
const saveConflict = ref(false)
const questionnaireOpen = ref(false)
const pickerOpen = ref(false)
/** 从灵感图详情返回时恢复选择器与正在替换的参考图行；普通打开前会清空。 */
const pickerRestore = ref<InspirationPickerRestore | null>(null)
const replacingIndex = ref<number | null>(null)
/** 已被参考图引用的灵感图 id；替换某一行时排除该行自身，允许重新选中同一张。 */
const pickerExistingIds = computed(() => references.value
  .filter((_, index) => index !== replacingIndex.value)
  .map(reference => reference.inspiration_id))
const newTagName = ref('')
const newTagCategory = ref<ShootPlanTagCategory>('scene')
const customFocus = ref('')
const shareURL = ref('')
let hydrating = true
let suppressSave = false
let changeVersion = 0
let saveTimer: number | undefined
let saveFlight: Promise<boolean> | null = null

const shotTotals = computed(() => shootPlanShotTotal(plan.value))
const hasPlan = computed(() => Boolean(plan.value.summary.trim()) || plan.value.shot_sizes.some(item => item.count > 0 || item.note.trim()))
const shootMeta = computed(() => {
  const shooting = record.value?.shooting
  if (!shooting) return ''
  return [
    shootingTimeLabel(shooting, locale.value),
    shooting.location.trim(),
    shooting.person.trim(),
    shooting.kind ? t(`projects.shooting.${shooting.kind}`) : '',
  ].filter(Boolean).join(' · ')
})
const saveLabel = computed(() => ({ saved: t('shootPlan.meta.saved'), saving: t('shootPlan.meta.saving'), unsaved: t('shootPlan.meta.unsaved'), error: t('shootPlan.meta.saveError') })[savingState.value])
const submittedAt = computed(() => record.value?.questionnaire_submitted_at ? formatDateTime(record.value.questionnaire_submitted_at) : '')
const focusLabel = (preset: string) => {
  const key = focusPresetKey(preset)
  return key ? t(`shootPlan.questionnaire.focusPreset.${key}`) : preset
}

/** 重点记录预置值使用中文数据，界面按语言映射为可读文案。 */
function focusPresetKey(preset: string): string {
  return ({ 宝宝跑动: 'running', 牵手: 'holdingHands', 拥抱: 'hug', 全家合照: 'familyPhoto', 细节抓拍: 'details', 道具互动: 'props' } as Record<string, string>)[preset] || ''
}

/** 统一按当前语言格式化服务器返回的带时区时间。 */
function formatDateTime(value: string): string {
  try {
    return new Intl.DateTimeFormat(locale.value, { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  } catch { return '' }
}

/** 把服务端快照写入本地编辑状态；同步抑制 watcher，避免加载触发自动保存。 */
function applyRecord(result: ShootPlanRecord) {
  suppressSave = true
  record.value = result
  questionnaire.value = normalizeShootPlanQuestionnaire(result.questionnaire)
  plan.value = normalizeShootPlanContent(result.plan)
  tags.value = Array.isArray(result.tags) ? result.tags.map(tag => ({ ...tag })) : []
  references.value = Array.isArray(result.references) ? result.references.map(reference => ({ ...reference })) : []
  suppressSave = false
  hydrating = false
}

async function loadPlan() {
  loading.value = true
  loadFailed.value = false
  hydrating = true
  try {
    const result = await api.projectShootPlan(projectID.value)
    applyRecord(result)
    // 尚未生成或问卷未提交时展开问卷，摄影师可以直接核对和补填。
    questionnaireOpen.value = result.questionnaire_status !== 'submitted' || !hasPlan.value
    savingState.value = 'saved'
    saveConflict.value = false
  } catch { loadFailed.value = true }
  finally { hydrating = false; loading.value = false }
}

/** 只提交服务端认可的字段，参考图不把本地展示地址写回数据库。 */
function referencesForSave(): ShootPlanReference[] {
  return references.value.map(({ inspiration_id, reason, tag_names }) => ({ inspiration_id, reason, tag_names }))
}

function scheduleSave() {
  if (hydrating || suppressSave || !record.value) return
  changeVersion += 1
  savingState.value = 'unsaved'
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => { void saveNow() }, 900)
}

/** 保存完整策划快照；响应期间有新的编辑时只推进修订号，不覆盖本地内容。 */
async function saveNow(): Promise<boolean> {
  if (!record.value || hydrating) return false
  if (saveFlight) return saveFlight
  if (saveTimer) { window.clearTimeout(saveTimer); saveTimer = undefined }
  const version = changeVersion
  savingState.value = 'saving'
  saveFlight = (async () => {
    try {
      const updated = await api.saveProjectShootPlan(projectID.value, {
        revision: record.value!.revision, questionnaire: questionnaire.value, plan: plan.value,
        tags: tags.value, references: referencesForSave(),
      })
      if (version === changeVersion) {
        applyRecord(updated)
        savingState.value = 'saved'
      } else {
        record.value = { ...record.value!, revision: updated.revision, business_id: updated.business_id, updated_at: updated.updated_at }
        savingState.value = 'unsaved'
      }
      saveConflict.value = false
      return true
    } catch (error) {
      saveConflict.value = error instanceof ApiError && error.status === 409
      savingState.value = 'error'
      ElMessage.error(t(saveConflict.value ? 'shootPlan.messages.conflict' : 'shootPlan.messages.saveFailed'))
      return false
    } finally { saveFlight = null }
  })()
  return saveFlight
}

/** 生成、分享和导出前必须排空自动保存，确保服务端修订号与页面一致。 */
async function flushSave(): Promise<boolean> {
  while (saveTimer || savingState.value === 'unsaved' || savingState.value === 'saving' || savingState.value === 'error') {
    if (saveConflict.value) { ElMessage.error(t('shootPlan.messages.conflict')); return false }
    if (saveFlight) await saveFlight
    else if (!await saveNow()) return false
    if (savingState.value === 'error') return false
  }
  return true
}

/** 一键生成：先保存问卷，再让服务端生成规则基线并按配置尝试 AI 增强。 */
async function generate() {
  if (generating.value || !record.value) return
  generating.value = true
  try {
    if (!await flushSave() || !record.value) return
    const result = await api.generateProjectShootPlan(projectID.value, { revision: record.value.revision, locale: locale.value, questionnaire: questionnaire.value })
    applyRecord(result)
    savingState.value = 'saved'
    if (result.generated_by === 'ai') ElMessage.success(t('shootPlan.messages.generatedAi'))
    else if (result.ai_fallback) ElMessage.warning(t('shootPlan.messages.fallback'))
    else ElMessage.success(t('shootPlan.messages.generatedRules'))
  } catch (error) {
    const conflict = error instanceof ApiError && error.status === 409
    ElMessage.error(t(conflict ? 'shootPlan.messages.conflict' : 'shootPlan.messages.generateFailed'))
  } finally { generating.value = false }
}

/** 打开或轮换客户问卷链接；明文令牌只在本次响应中返回，刷新页面后需要重新生成。 */
async function shareQuestionnaire() {
  if (shareBusy.value || !record.value) return
  shareBusy.value = true
  try {
    if (!await flushSave() || !record.value) return
    const result = await api.shareProjectShootPlanQuestionnaire(projectID.value, record.value.revision)
    record.value = { ...record.value, revision: result.revision, questionnaire_shared: true }
    shareURL.value = `${window.location.origin}${result.path}`
    ElMessage.success(t('shootPlan.messages.shareCreated'))
  } catch { ElMessage.error(t('shootPlan.messages.shareFailed')) }
  finally { shareBusy.value = false }
}

async function revokeQuestionnaire() {
  if (shareBusy.value || !record.value) return
  try { await ElMessageBox.confirm(t('shootPlan.messages.revokeConfirm'), t('shootPlan.messages.revokeTitle'), { confirmButtonText: t('shootPlan.actions.revokeShare'), cancelButtonText: t('common.cancel') }) } catch { return }
  shareBusy.value = true
  try {
    if (!await flushSave() || !record.value) return
    const result = await api.revokeProjectShootPlanQuestionnaire(projectID.value, record.value.revision)
    record.value = { ...record.value, revision: result.revision, questionnaire_shared: false }
    shareURL.value = ''
    ElMessage.success(t('shootPlan.messages.revoked'))
  } catch { ElMessage.error(t('shootPlan.messages.revokeFailed')) }
  finally { shareBusy.value = false }
}

async function copyShareLink() {
  if (!shareURL.value) return
  try { await navigator.clipboard.writeText(shareURL.value); ElMessage.success(t('shootPlan.messages.copied')) }
  catch { ElMessage.error(t('shootPlan.messages.copyFailed')) }
}

/** 标签点击跳转图库；服务端保存后才有可用 tag_id。 */
function openTag(tag: ShootPlanTag) {
  if (!tag.tag_id) { ElMessage.warning(t('shootPlan.tags.noId')); return }
  void router.push({ name: 'gallery', query: { tags: tag.tag_id } })
}

function addTag() {
  const name = newTagName.value.trim()
  if (!name) return
  if (tags.value.length >= 40) { ElMessage.warning(t('shootPlan.tags.limit')); return }
  if (tags.value.some(tag => tag.name === name)) { newTagName.value = ''; return }
  tags.value.push({ name, category: newTagCategory.value, source: 'manual' })
  newTagName.value = ''
}

function removeTag(index: number) { tags.value.splice(index, 1) }

function addComposition() { plan.value.compositions.push({ name: '', note: '' }) }
function removeComposition(index: number) { plan.value.compositions.splice(index, 1) }
function addTip() { plan.value.lighting.tips.push('') }
function removeTip(index: number) { plan.value.lighting.tips.splice(index, 1) }
function addActionGroup() { plan.value.actions.push({ group: '', ideas: [''] }) }
function removeActionGroup(index: number) { plan.value.actions.splice(index, 1) }
function addIdea(groupIndex: number) { plan.value.actions[groupIndex].ideas.push('') }
function removeIdea(groupIndex: number, ideaIndex: number) { plan.value.actions[groupIndex].ideas.splice(ideaIndex, 1) }

function addFocus() {
  const value = customFocus.value.trim()
  if (!value || questionnaire.value.focus.includes(value)) { customFocus.value = ''; return }
  if (questionnaire.value.focus.length >= 10) { ElMessage.warning(t('shootPlan.questionnaire.focusLimit')); return }
  questionnaire.value.focus.push(value)
  customFocus.value = ''
}

function openPicker(index: number | null = null) {
  pickerRestore.value = null
  replacingIndex.value = index
  pickerOpen.value = true
}

/** 选择灵感图后只保存业务 UUID 和说明；缩略图字段由服务端读取时补充。返回 false 表示达到上限未添加。 */
function chooseInspiration(item: InspirationRecord): boolean {
  const reason = replacingIndex.value === null ? '' : references.value[replacingIndex.value]?.reason || ''
  const next: ShootPlanReference = {
    inspiration_id: item.business_id, reason, tag_names: (item.tag_names || []).slice(0, 10),
    image_key: item.image_key, file_name: item.file_name, file_hash: item.file_hash,
  }
  if (replacingIndex.value === null) {
    if (references.value.length >= 12) { ElMessage.warning(t('shootPlan.references.limit')); return false }
    references.value.push(next)
  } else {
    references.value.splice(replacingIndex.value, 1, next)
  }
  replacingIndex.value = null
  return true
}

function removeReference(index: number) { references.value.splice(index, 1) }

/** 重新按标签匹配参考图会覆盖手工替换结果，因此先让用户确认。 */
async function refreshReferences() {
  if (!record.value || generating.value) return
  if (references.value.length) {
    try { await ElMessageBox.confirm(t('shootPlan.messages.refreshConfirm'), t('shootPlan.actions.refreshReferences'), { confirmButtonText: t('shootPlan.actions.refreshReferences'), cancelButtonText: t('common.cancel') }) } catch { return }
  }
  try {
    if (!await flushSave()) return
    const result = await api.matchProjectShootPlanReferences(projectID.value, { tags: tags.value, people_count: questionnaire.value.people_count, locale: locale.value })
    references.value = result.items
    ElMessage.success(t('shootPlan.messages.refreshed'))
  } catch { ElMessage.error(t('shootPlan.messages.refreshFailed')) }
}

/** 导出前读取最多 12 张缩略图并内联为 data URL，生成的 HTML 可离线打开。 */
async function exportPlan() {
  if (!record.value || exporting.value) return
  if (!hasPlan.value) { ElMessage.warning(t('shootPlan.export.empty')); return }
  exporting.value = true
  try {
    if (!await flushSave() || !record.value) return
    const images: ShootPlanExportImage[] = []
    for (const reference of references.value) {
      if (!reference.image_key) { images.push({ reference, dataUrl: '' }); continue }
      try { images.push({ reference, dataUrl: await blobToDataUrl(await api.thumbnail(reference.image_key)) }) }
      catch { images.push({ reference, dataUrl: '' }) }
    }
    const labels = {
      lang: locale.value,
      title: t('shootPlan.export.docTitle'), project: t('shootPlan.export.project'), shooting: t('shootPlan.export.shooting'),
      generated: t('shootPlan.export.generated'), generatedRules: t('shootPlan.status.generatedRules'), generatedAi: t('shootPlan.status.generatedAi'),
      summary: t('shootPlan.plan.summary'), shotSizes: t('shootPlan.plan.shotSizes'), total: t('shootPlan.plan.total'),
      composition: t('shootPlan.plan.composition'), lighting: t('shootPlan.plan.lighting'), direction: t('shootPlan.plan.direction'),
      mood: t('shootPlan.plan.mood'), tips: t('shootPlan.plan.tips'), actions: t('shootPlan.plan.actions'),
      tags: t('shootPlan.tags.title'), references: t('shootPlan.references.title'), noReferences: t('shootPlan.references.empty'),
      questionnaire: t('shootPlan.export.questionnaire'), people: t('shootPlan.questionnaire.people'), styles: t('shootPlan.questionnaire.styles'),
      props: t('shootPlan.questionnaire.props'), dislikes: t('shootPlan.questionnaire.dislikes'),
      shotSize: Object.fromEntries(SHOOT_PLAN_SHOT_KEYS.map(key => [key, t(`shootPlan.plan.shotSize.${key}`)])) as Record<ShootPlanShotKey, string>,
      exportedAt: t('shootPlan.export.exportedAt'),
    }
    const html = buildShootPlanHtml(record.value, labels, images, shootMeta.value, formatDateTime(new Date().toISOString()))
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${(record.value.title || 'shoot-plan').replace(/[\\/:*?"<>|]/g, '_')}-${t('shootPlan.export.fileSuffix')}.html`
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    ElMessage.success(t('shootPlan.export.success'))
  } catch { ElMessage.error(t('shootPlan.export.failed')) }
  finally { exporting.value = false }
}

function goBack() { void router.push(`/projects/${encodeURIComponent(projectID.value)}`) }
/** 客户端可能在另一设备提交问卷，页面重新可见时静默刷新且不打断当前编辑。 */
async function refreshWhenVisible() {
  if (document.visibilityState !== 'visible' || savingState.value !== 'saved' || generating.value || shareBusy.value) return
  try {
    const result = await api.projectShootPlan(projectID.value)
    if (savingState.value === 'saved' && !generating.value) applyRecord(result)
  } catch { /* 静默刷新失败保留当前已保存内容，用户可以继续编辑。 */ }
}
function warnPending(event: BeforeUnloadEvent) { if (savingState.value !== 'saved') { event.preventDefault(); event.returnValue = '' } }
const visibilityHandler = () => { void refreshWhenVisible() }

watch([questionnaire, plan, tags, references], () => scheduleSave(), { deep: true, flush: 'sync' })
watch(projectID, () => { if (projectID.value) { shareURL.value = ''; void loadPlan() } })
watch(pickerOpen, open => { if (!open) pickerRestore.value = null })
onMounted(() => {
  window.addEventListener('beforeunload', warnPending)
  document.addEventListener('visibilitychange', visibilityHandler)
  // 从选择器进入灵感图详情后返回：恢复选择器状态，并还原正在替换的参考图行。
  restoreInspirationPickerAfterMount(restore => {
    pickerRestore.value = restore
    replacingIndex.value = typeof restore.context?.replacingIndex === 'number' ? restore.context.replacingIndex : null
    pickerOpen.value = true
  })
  void loadPlan()
})
onBeforeUnmount(() => { window.removeEventListener('beforeunload', warnPending); document.removeEventListener('visibilitychange', visibilityHandler); if (saveTimer) window.clearTimeout(saveTimer) })
onBeforeRouteLeave(async () => {
  if (loading.value) return true
  return flushSave()
})
</script>

<template>
  <main id="main-content" class="shoot-plan-main" :class="{ 'is-loading': loading }">
    <div v-if="loading" class="plan-state">{{ t('common.loading') }}</div>
    <div v-else-if="loadFailed || !record" class="plan-state plan-error"><p>{{ t('shootPlan.meta.loadError') }}</p><el-button @click="loadPlan">{{ t('common.retry') }}</el-button></div>
    <template v-else>
      <header class="plan-header">
        <el-button class="plan-back" text :icon="ArrowLeft" @click="goBack">{{ t('shootPlan.meta.back') }}</el-button>
        <div class="plan-heading">
          <h1>{{ t('shootPlan.meta.title') }}</h1>
          <p>{{ record.title }}<span v-if="shootMeta"> · {{ shootMeta }}</span></p>
        </div>
        <span class="plan-save" :class="`is-${savingState}`" role="status">{{ saveLabel }}</span>
      </header>

      <div class="plan-toolbar">
        <el-button type="primary" :icon="MagicStick" :loading="generating" :disabled="savingState === 'saving' || shareBusy" @click="generate">{{ hasPlan ? t('shootPlan.actions.regenerate') : t('shootPlan.actions.generate') }}</el-button>
        <el-button :icon="Refresh" :disabled="!hasPlan || generating" @click="refreshReferences">{{ t('shootPlan.actions.refreshReferences') }}</el-button>
        <el-button :icon="Download" :loading="exporting" :disabled="!hasPlan || generating" @click="exportPlan">{{ t('shootPlan.actions.export') }}</el-button>
        <el-button :icon="Link" :loading="shareBusy" @click="shareQuestionnaire">{{ record.questionnaire_shared ? t('shootPlan.actions.shareAgain') : t('shootPlan.actions.share') }}</el-button>
        <el-button v-if="record.questionnaire_shared" text type="danger" :disabled="shareBusy" @click="revokeQuestionnaire">{{ t('shootPlan.actions.revokeShare') }}</el-button>
        <el-button v-if="saveConflict" text @click="loadPlan">{{ t('common.retry') }}</el-button>
      </div>

      <el-alert v-if="record.ai_fallback" class="plan-alert" type="warning" :closable="false" :title="t('shootPlan.status.fallback')" />
      <el-alert v-else-if="record.generated_by === 'rules' && hasPlan" class="plan-alert" type="info" :closable="false" :title="t('shootPlan.status.generatedRules')" />

      <section class="plan-section questionnaire-section" :aria-label="t('shootPlan.questionnaire.title')">
        <div class="section-head">
          <h2>{{ t('shootPlan.questionnaire.title') }}</h2>
          <span class="status-pill" :class="{ 'is-submitted': record.questionnaire_status === 'submitted' }">{{ t(record.questionnaire_status === 'submitted' ? 'shootPlan.questionnaire.submitted' : 'shootPlan.questionnaire.pending') }}</span>
          <el-button text @click="questionnaireOpen = !questionnaireOpen">{{ t(questionnaireOpen ? 'shootPlan.actions.collapse' : 'shootPlan.actions.expand') }}</el-button>
        </div>
        <p class="section-hint">{{ t('shootPlan.questionnaire.hint') }}</p>
        <p v-if="submittedAt" class="section-hint">{{ t('shootPlan.questionnaire.submittedAt') }}{{ submittedAt }}</p>
        <div v-if="shareURL" class="share-link">
          <el-input :model-value="shareURL" readonly :aria-label="t('shootPlan.questionnaire.shareLink')" />
          <el-button :icon="CopyDocument" @click="copyShareLink">{{ t('shootPlan.actions.copyLink') }}</el-button>
        </div>
        <p v-else-if="record.questionnaire_shared" class="section-hint">{{ t('shootPlan.questionnaire.sharedOnce') }}</p>
        <div v-show="questionnaireOpen" class="questionnaire-form">
          <label>{{ t('shootPlan.questionnaire.people') }}<el-input v-model="questionnaire.people" maxlength="200" :placeholder="t('shootPlan.questionnaire.peoplePlaceholder')" /></label>
          <label>{{ t('shootPlan.questionnaire.peopleCount') }}<el-input-number v-model="questionnaire.people_count" :min="0" :max="30" controls-position="right" /></label>
          <label>{{ t('shootPlan.questionnaire.babyAge') }}<el-input v-model="questionnaire.baby_age" maxlength="32" :placeholder="t('shootPlan.questionnaire.babyAgePlaceholder')" /></label>
          <div class="field-group"><span>{{ t('shootPlan.questionnaire.gender') }}</span><el-radio-group v-model="questionnaire.baby_gender"><el-radio value="">{{ t('shootPlan.questionnaire.genderNone') }}</el-radio><el-radio value="boy">{{ t('shootPlan.questionnaire.genderBoy') }}</el-radio><el-radio value="girl">{{ t('shootPlan.questionnaire.genderGirl') }}</el-radio></el-radio-group></div>
          <label>{{ t('shootPlan.questionnaire.location') }}<el-input v-model="questionnaire.location" maxlength="240" :placeholder="t('shootPlan.questionnaire.locationPlaceholder')" /></label>
          <label>{{ t('shootPlan.questionnaire.time') }}<el-input v-model="questionnaire.time" maxlength="120" :placeholder="t('shootPlan.questionnaire.timePlaceholder')" /></label>
          <div class="field-group is-wide"><span>{{ t('shootPlan.questionnaire.styles') }}</span><el-checkbox-group v-model="questionnaire.styles"><el-checkbox v-for="style in SHOOT_PLAN_STYLES" :key="style" :value="style">{{ t(`shootPlan.questionnaire.style.${style}`) }}</el-checkbox></el-checkbox-group></div>
          <div class="field-group is-wide"><span>{{ t('shootPlan.questionnaire.focus') }}</span><el-checkbox-group v-model="questionnaire.focus"><el-checkbox v-for="preset in SHOOT_PLAN_FOCUS_PRESETS" :key="preset" :value="preset">{{ focusLabel(preset) }}</el-checkbox></el-checkbox-group><div class="inline-add"><el-input v-model="customFocus" maxlength="40" :placeholder="t('shootPlan.questionnaire.focusPlaceholder')" @keyup.enter="addFocus" /><el-button :icon="Plus" @click="addFocus">{{ t('shootPlan.actions.add') }}</el-button></div></div>
          <label class="is-wide">{{ t('shootPlan.questionnaire.dislikes') }}<el-input v-model="questionnaire.dislikes" maxlength="1000" :placeholder="t('shootPlan.questionnaire.dislikesPlaceholder')" /></label>
          <label class="is-wide">{{ t('shootPlan.questionnaire.props') }}<el-input v-model="questionnaire.props" maxlength="240" :placeholder="t('shootPlan.questionnaire.propsPlaceholder')" /></label>
          <label class="is-wide">{{ t('shootPlan.questionnaire.notes') }}<el-input v-model="questionnaire.notes" type="textarea" :rows="3" maxlength="2000" :placeholder="t('shootPlan.questionnaire.notesPlaceholder')" /></label>
        </div>
      </section>

      <section class="plan-section" :aria-label="t('shootPlan.plan.title')">
        <div class="section-head"><h2>{{ t('shootPlan.plan.title') }}</h2><span class="status-pill">{{ t('shootPlan.plan.total') }} {{ shotTotals }}</span></div>
        <div v-if="!hasPlan" class="empty-plan"><Camera /><p>{{ t('shootPlan.plan.empty') }}</p><el-button type="primary" :icon="MagicStick" :loading="generating" @click="generate">{{ t('shootPlan.actions.generate') }}</el-button></div>
        <template v-else>
          <div class="plan-field"><span>{{ t('shootPlan.plan.summary') }}</span><el-input v-model="plan.summary" type="textarea" :rows="3" maxlength="2000" /></div>
          <div class="plan-field"><span>{{ t('shootPlan.plan.shotSizes') }}</span>
            <div class="shot-size-list">
              <div v-for="item in plan.shot_sizes" :key="item.key" class="shot-size-row">
                <strong>{{ t(`shootPlan.plan.shotSize.${item.key}`) }}</strong>
                <el-input-number v-model="item.count" :min="0" :max="200" controls-position="right" :aria-label="t(`shootPlan.plan.shotSize.${item.key}`)" />
                <el-input v-model="item.note" maxlength="300" :placeholder="t('shootPlan.plan.notePlaceholder')" />
              </div>
            </div>
          </div>
          <div class="plan-field"><span>{{ t('shootPlan.plan.composition') }}</span>
            <div v-for="(item, index) in plan.compositions" :key="index" class="pair-row"><el-input v-model="item.name" maxlength="64" :placeholder="t('shootPlan.plan.compositionName')" /><el-input v-model="item.note" maxlength="300" :placeholder="t('shootPlan.plan.compositionNote')" /><el-button text type="danger" :icon="Delete" :aria-label="t('shootPlan.actions.remove')" @click="removeComposition(index)" /></div>
            <el-button text :icon="Plus" @click="addComposition">{{ t('shootPlan.plan.addComposition') }}</el-button>
          </div>
          <div class="plan-field"><span>{{ t('shootPlan.plan.lighting') }}</span>
            <div class="lighting-grid"><label>{{ t('shootPlan.plan.direction') }}<el-input v-model="plan.lighting.direction" maxlength="120" /></label><label>{{ t('shootPlan.plan.mood') }}<el-input v-model="plan.lighting.mood" maxlength="120" /></label></div>
            <div v-for="(tip, index) in plan.lighting.tips" :key="index" class="single-row"><el-input v-model="plan.lighting.tips[index]" maxlength="300" :placeholder="t('shootPlan.plan.tipPlaceholder')" /><el-button text type="danger" :icon="Delete" :aria-label="t('shootPlan.actions.remove')" @click="removeTip(index)" /></div>
            <el-button text :icon="Plus" @click="addTip">{{ t('shootPlan.plan.addTip') }}</el-button>
          </div>
          <div class="plan-field"><span>{{ t('shootPlan.plan.actions') }}</span>
            <div v-for="(action, groupIndex) in plan.actions" :key="groupIndex" class="action-group">
              <div class="single-row"><el-input v-model="action.group" maxlength="64" :placeholder="t('shootPlan.plan.groupPlaceholder')" /><el-button text type="danger" :icon="Delete" :aria-label="t('shootPlan.actions.remove')" @click="removeActionGroup(groupIndex)" /></div>
              <div v-for="(idea, ideaIndex) in action.ideas" :key="ideaIndex" class="single-row is-indented"><el-input v-model="action.ideas[ideaIndex]" maxlength="300" :placeholder="t('shootPlan.plan.ideaPlaceholder')" /><el-button text type="danger" :icon="Delete" :aria-label="t('shootPlan.actions.remove')" @click="removeIdea(groupIndex, ideaIndex)" /></div>
              <el-button text :icon="Plus" @click="addIdea(groupIndex)">{{ t('shootPlan.plan.addIdea') }}</el-button>
            </div>
            <el-button text :icon="Plus" @click="addActionGroup">{{ t('shootPlan.plan.addGroup') }}</el-button>
          </div>
        </template>
      </section>

      <section class="plan-section" :aria-label="t('shootPlan.tags.title')">
        <div class="section-head"><h2>{{ t('shootPlan.tags.title') }}</h2></div>
        <p class="section-hint">{{ t('shootPlan.tags.hint') }}</p>
        <div class="tag-list">
          <span v-for="(tag, index) in tags" :key="`${tag.name}:${index}`" class="tag-chip" :class="`cat-${tag.category}`">
            <button type="button" class="tag-open" @click="openTag(tag)">{{ tag.name }}</button>
            <button type="button" class="tag-remove" :aria-label="t('shootPlan.actions.remove')" @click="removeTag(index)">×</button>
          </span>
          <span v-if="!tags.length" class="section-hint">{{ t('shootPlan.tags.empty') }}</span>
        </div>
        <div class="inline-add tag-add"><el-input v-model="newTagName" maxlength="64" :placeholder="t('shootPlan.tags.addPlaceholder')" @keyup.enter="addTag" /><el-select v-model="newTagCategory" :aria-label="t('shootPlan.tags.categoryLabel')"><el-option v-for="category in ['scene','people','shot','style','light','prop']" :key="category" :label="t(`shootPlan.tags.category.${category}`)" :value="category" /></el-select><el-button :icon="Plus" @click="addTag">{{ t('shootPlan.actions.add') }}</el-button></div>
      </section>

      <section class="plan-section" :aria-label="t('shootPlan.references.title')">
        <div class="section-head"><h2>{{ t('shootPlan.references.title') }}</h2><el-button text :icon="Plus" @click="openPicker(null)">{{ t('shootPlan.references.add') }}</el-button></div>
        <p class="section-hint">{{ t('shootPlan.references.hint') }}</p>
        <div v-if="references.length" class="reference-grid">
          <article v-for="(reference, index) in references" :key="`${reference.inspiration_id}:${index}`" class="reference-card">
            <InspirationPickerImage v-if="reference.image_key" :storekey="reference.image_key" :label="reference.file_name || ''" />
            <div v-else class="reference-placeholder">{{ (reference.file_name || '?').slice(0, 1) }}</div>
            <div class="reference-copy"><el-input v-model="reference.reason" type="textarea" :rows="2" maxlength="300" :placeholder="t('shootPlan.references.reasonPlaceholder')" /><div class="reference-actions"><el-button text @click="openPicker(index)">{{ t('shootPlan.references.replace') }}</el-button><el-button text type="danger" @click="removeReference(index)">{{ t('shootPlan.actions.remove') }}</el-button></div></div>
          </article>
        </div>
        <p v-else class="empty-hint">{{ t('shootPlan.references.empty') }}</p>
      </section>
    </template>
  </main>
  <ProjectInspirationPicker v-model="pickerOpen" :add="chooseInspiration" :existing-ids="pickerExistingIds" :restore="pickerRestore" :restore-context="{ replacingIndex }" />
</template>

<style scoped>
/* 页面沿用全局主题令牌；只有标签分类使用低饱和底色帮助区分，不作为唯一状态表达。 */
.shoot-plan-main { width: min(calc(100vw - 310px), 1080px); min-height: 100svh; margin-left: calc(228px + max(0px, (100vw - 1348px) / 2)); padding: 28px 0 96px; }
.shoot-plan-main.is-loading { display: grid; place-items: center; }
.plan-state { display: grid; min-height: 60vh; justify-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.plan-error { color: var(--danger); }
.plan-header { display: flex; align-items: flex-start; gap: 16px; margin-bottom: 18px; }
.plan-back { flex: 0 0 auto; padding-left: 0; color: var(--muted); }
.plan-heading { min-width: 0; flex: 1; }
.plan-heading h1 { margin: 0; font-size: clamp(22px, 3vw, 30px); font-weight: 600; }
.plan-heading p { margin: 4px 0 0; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.plan-save { flex: 0 0 auto; color: var(--muted); font-size: 12px; }
.plan-save.is-error { color: var(--danger); }
.plan-save.is-saved { color: var(--success); }
.plan-toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.plan-toolbar :deep(.el-button) { margin-left: 0; }
.plan-alert { margin-bottom: 12px; }
.plan-section { padding: 24px 0; border-top: 1px solid var(--line); }
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
.section-head h2 { flex: 1; margin: 0; font-size: 18px; font-weight: 500; }
.section-head :deep(.el-button) { margin-left: 0; }
.section-hint { margin: 0 0 12px; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.status-pill { padding: 2px 10px; border-radius: 999px; background: var(--surface-muted); color: var(--muted); font-size: 12px; }
.status-pill.is-submitted { background: color-mix(in srgb, var(--success) 14%, transparent); color: var(--success); }
.share-link { display: flex; align-items: center; gap: 8px; margin-bottom: 14px; }
.questionnaire-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 20px; }
.questionnaire-form label, .questionnaire-form .field-group { display: grid; gap: 6px; color: var(--muted); font-size: 13px; }
.questionnaire-form label.is-wide, .questionnaire-form .field-group.is-wide { grid-column: 1 / -1; }
.questionnaire-form :deep(.el-input-number) { width: 100%; }
.field-group > span { color: var(--muted); font-size: 13px; }
.inline-add { display: flex; gap: 8px; margin-top: 8px; }
.inline-add :deep(.el-input) { flex: 1; }
.plan-field { display: grid; gap: 8px; margin-bottom: 18px; }
.plan-field > span { color: var(--muted); font-size: 13px; }
.shot-size-list { display: grid; gap: 8px; }
.shot-size-row { display: grid; grid-template-columns: 64px 120px minmax(0, 1fr); align-items: center; gap: 10px; }
.shot-size-row strong { font-size: 14px; font-weight: 500; }
.pair-row, .single-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.pair-row :deep(.el-input:first-child) { flex: 0 0 170px; }
.single-row :deep(.el-input) { flex: 1; }
.single-row.is-indented { padding-left: 24px; }
.lighting-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.lighting-grid label { display: grid; gap: 6px; color: var(--muted); font-size: 13px; }
.action-group { padding: 12px 0; border-bottom: 1px dashed var(--line); }
.empty-plan { display: grid; justify-items: center; gap: 10px; padding: 44px 16px; color: var(--muted); text-align: center; }
.empty-plan .el-icon, .empty-plan > svg { width: 34px; height: 34px; color: var(--accent); }
.empty-plan p { margin: 0; }
.tag-list { display: flex; flex-wrap: wrap; gap: 8px; }
.tag-chip { display: inline-flex; align-items: center; overflow: hidden; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); }
.tag-open, .tag-remove { border: 0; background: transparent; color: var(--ink); font: inherit; cursor: pointer; }
.tag-open { padding: 5px 4px 5px 12px; font-size: 13px; }
.tag-open:hover { color: var(--accent); }
.tag-remove { padding: 5px 11px 5px 7px; color: var(--muted); font-size: 15px; line-height: 1; }
.tag-remove:hover { color: var(--danger); }
.tag-chip.cat-scene { background: color-mix(in srgb, #3b82f6 10%, var(--surface)); }
.tag-chip.cat-people { background: color-mix(in srgb, #22c55e 10%, var(--surface)); }
.tag-chip.cat-shot { background: color-mix(in srgb, #f59e0b 12%, var(--surface)); }
.tag-chip.cat-style { background: color-mix(in srgb, #a855f7 10%, var(--surface)); }
.tag-chip.cat-light { background: color-mix(in srgb, #f43f5e 10%, var(--surface)); }
.tag-chip.cat-prop { background: var(--surface-muted); }
.tag-add { margin-top: 14px; }
.tag-add :deep(.el-select) { width: 150px; }
.reference-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 14px; }
.reference-card { min-width: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.reference-copy { display: grid; gap: 6px; padding: 10px; }
.reference-actions { display: flex; justify-content: space-between; }
.reference-actions :deep(.el-button) { margin-left: 0; padding: 4px 6px; }
.reference-placeholder { display: grid; aspect-ratio: 4 / 3; place-items: center; background: var(--surface-muted); color: var(--muted); font-size: 28px; }
.empty-hint { padding: 24px; border: 1px dashed var(--line); border-radius: 12px; color: var(--muted); text-align: center; }
@media (max-width: 900px) {
  .shoot-plan-main { width: 100%; margin: 0; padding: 16px 12px calc(96px + env(safe-area-inset-bottom)); }
  .plan-header { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  .plan-back { grid-column: 1 / -1; }
  .plan-heading { grid-column: 1 / 2; }
  .plan-save { grid-column: 2 / 3; align-self: center; }
  .questionnaire-form, .lighting-grid { grid-template-columns: minmax(0, 1fr); }
  .shot-size-row { grid-template-columns: 56px 104px minmax(0, 1fr); }
  .pair-row { flex-wrap: wrap; }
  .pair-row :deep(.el-input:first-child) { flex: 1 1 140px; }
  .plan-toolbar :deep(.el-button), .tag-remove, .tag-open { min-height: 40px; }
  .reference-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
}
</style>
