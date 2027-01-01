<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3'
import { Aim, ArrowLeft, ArrowRight, BottomRight, Delete, Edit } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useResourceContextMenu } from '../resourceContextMenu'
import { useResourceResize } from '../resourceResize'
import { useResourceMovement } from '../resourceMovement'
import { api } from '../../api/client'
import { projectReadContext } from '../projectReadContext'
import type { InspirationRecord } from '../../api/types'
import InspirationThumbnail from '../../components/InspirationThumbnail.vue'
import ProjectImageAnchorDialog from './ProjectImageAnchorDialog.vue'

const props = defineProps<NodeViewProps>()
const readContext = inject(projectReadContext, null)
const readOnly = computed(() => readContext?.readOnly.value ?? false)
/** 阅读模式单击打开浏览器；其他节点继续使用既有附件预览。 */
function openReadImage() {
  const position = props.getPos()
  if (readOnly.value && typeof position === 'number') readContext?.openImage(position)
}
const { canMoveBefore, canMoveAfter, move, touchDragging, startBlockTouch, startMouseDrag, selectResource } = useResourceMovement(props)
const router = useRouter()
const { t, locale } = useI18n({ useScope: 'global' })
const url = ref('')
const loading = ref(false)
const failed = ref(false)
const detailsOpen = ref(false)
const detailsLoading = ref(false)
const detailsFailed = ref(false)
const anchorEditorOpen = ref(false)
const record = ref<InspirationRecord | null>(null)
const { widthLabel, smallMode, originalMode, setSizePreset, draftWidth, cornerResizing, displayWidth, beginResize, previewWidth, commitWidth, startCornerResize, moveCornerResize, finishCornerResize, cancelCornerResize, resizeWithKeyboard } = useResourceResize(props)
const inspirationID = computed(() => String(props.node.attrs.src ?? '').replace(/^inspiration:\/\//, ''))
const imageDimensions = computed(() => {
  const metadata = record.value?.image_metadata
  if (!metadata?.image_width || !metadata.image_height) return ''
  return `${metadata.image_width} × ${metadata.image_height}`
})
let requestVersion = 0
let recordRequest: { id: string; promise: Promise<InspirationRecord> } | null = null

/** 读取当前用户有权访问的灵感图记录；同一节点的图片和详情共用进行中的请求。 */
function loadRecord(): Promise<InspirationRecord> {
  const id = inspirationID.value
  if (!id) return Promise.reject(new Error('missing_inspiration_id'))
  if (record.value?.business_id === id) return Promise.resolve(record.value)
  if (recordRequest?.id === id) return recordRequest.promise
  let promise: Promise<InspirationRecord>
  promise = api.inspiration(id).then(item => {
    if (inspirationID.value === id) record.value = item
    return item
  }).finally(() => {
    if (recordRequest?.promise === promise) recordRequest = null
  })
  recordRequest = { id, promise }
  return promise
}

/** 从 inspiration:// 业务 ID 读取灵感图详情，再通过短期 object URL 显示受控图片。 */
async function load() {
  const current = ++requestVersion
  if (!inspirationID.value) { failed.value = true; return }
  loading.value = true
  failed.value = false
  try {
    const inspiration = await loadRecord()
    const blob = await api.download(inspiration.image_key)
    if (current === requestVersion) url.value = URL.createObjectURL(blob)
  } catch { if (current === requestVersion) failed.value = true }
  finally { if (current === requestVersion) loading.value = false }
}

async function openDetails() {
  detailsOpen.value = true
  detailsLoading.value = true
  detailsFailed.value = false
  try { await loadRecord() }
  catch { detailsFailed.value = true }
  finally { detailsLoading.value = false }
}

function openEditPage() {
  detailsOpen.value = false
  void router.push({ name: 'edit-inspiration', params: { id: inspirationID.value } })
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function remove() { props.deleteNode() }

/** 锚点对话框直接保存灵感图记录；更新本节点的记录后缩略图叠层立即刷新。 */
function applyAnchorRecord(updated: InspirationRecord) { record.value = updated }


watch(inspirationID, () => {
  requestVersion += 1
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = ''
  record.value = null
  recordRequest = null
  detailsOpen.value = false
  void load()
})
onMounted(() => { void load() })
onBeforeUnmount(() => { requestVersion += 1; if (url.value) URL.revokeObjectURL(url.value) })

// 查看与详情沿用当前节点的授权数据，不向菜单暴露下载链接。
useResourceContextMenu(props, {
 readOnly: () => readOnly.value, image: () => true,
 load: async () => api.download((await loadRecord()).image_key),
 filename: () => record.value?.file_name || 'image.png',
 view: () => { const position = props.getPos(); if (typeof position === 'number') readContext?.openImage(position) },
 details: () => { void openDetails() }, size: setSizePreset,
})
</script>

<template>
  <NodeViewWrapper
    class="project-resource-node inspiration-node"
    :class="{ 'is-selected': selected, 'is-corner-resizing': cornerResizing, 'is-touch-dragging': touchDragging, 'is-readonly': readOnly }"
    :style="{ width: `calc(${displayWidth}% - 12px)` }"
    :draggable="false"
    contenteditable="false"
    @mousedown="!readOnly && startMouseDrag($event)" @click="readOnly ? openReadImage() : selectResource($event)"
    @touchstart="!readOnly && startBlockTouch($event)"
    @dblclick.prevent.stop="!readOnly && openDetails()"
  >
    <figure
      class="project-resource-frame"
      role="button"
      tabindex="0"
      :aria-label="t('editor.detailTitle')"
      @keydown.enter.stop.prevent="readOnly ? openReadImage() : openDetails()"
      @keydown.space.stop.prevent="readOnly ? openReadImage() : openDetails()"
    >
      <InspirationThumbnail v-if="record" :record="record" show-anchors fit="contain" />
      <span v-else class="resource-placeholder">{{ loading ? t('common.loading') : failed ? t('projects.inspirationLoadFailed') : t('projects.toolbar.insertInspiration') }}</span>
    </figure>
    <el-tooltip v-if="selected && !readOnly" :content="t('projects.resizeMedia')" placement="bottom">
      <button class="resource-resize-handle" type="button" contenteditable="false" draggable="false"
        :aria-label="t('projects.resizeMedia')" @pointerdown.stop.prevent="startCornerResize"
        @pointermove.stop.prevent="moveCornerResize" @pointerup.stop.prevent="finishCornerResize"
        @pointercancel.stop="cancelCornerResize" @lostpointercapture="cancelCornerResize"
        @keydown.stop="resizeWithKeyboard" @click.stop @dblclick.stop @dragstart.stop.prevent>
        <el-icon><BottomRight /></el-icon>
      </button>
    </el-tooltip>
    <div v-if="selected && !readOnly" class="resource-controls" contenteditable="false" draggable="false" role="toolbar" :aria-label="t('projects.resourceActions')" @dblclick.stop>
      <div class="resource-size-presets">
        <el-tooltip :content="t('projects.smallMediaHint')"><el-button size="small" :type="smallMode ? 'primary' : 'default'" :aria-pressed="smallMode" @pointerdown.prevent @click.stop="setSizePreset(true)">{{ t('projects.smallMedia') }}</el-button></el-tooltip>
        <el-tooltip :content="t('projects.originalMediaHint')"><el-button size="small" :type="originalMode ? 'primary' : 'default'" :aria-pressed="originalMode" @pointerdown.prevent @click.stop="setSizePreset(false)">{{ t('projects.originalMedia') }}</el-button></el-tooltip>
      </div>
      <el-tooltip :content="t('editor.toolbarAnchors')"><el-button text :aria-label="t('editor.toolbarAnchors')" @pointerdown.prevent @click.stop="anchorEditorOpen = true"><el-icon><Aim /></el-icon></el-button></el-tooltip>
      <el-tooltip :content="t('projects.moveBefore')"><el-button text :disabled="!canMoveBefore" :aria-label="t('projects.moveBefore')" @pointerdown.prevent @click.stop="move(-1)"><el-icon><ArrowLeft /></el-icon></el-button></el-tooltip>
      <el-tooltip :content="t('projects.moveAfter')"><el-button text :disabled="!canMoveAfter" :aria-label="t('projects.moveAfter')" @pointerdown.prevent @click.stop="move(1)"><el-icon><ArrowRight /></el-icon></el-button></el-tooltip>
      <el-tooltip :content="t('projects.width')" placement="top">
      <label class="resource-width">
        <input
          type="range"
          min="30"
          max="100"
          :value="draftWidth"
          :aria-label="t('projects.width')"
          @pointerdown.stop="beginResize"
          @pointerup.stop="commitWidth"
          @pointercancel.stop="commitWidth"
          @keydown.stop="beginResize"
          @keyup.stop="commitWidth"
          @input.stop="previewWidth"
          @change.stop="commitWidth"
          @blur="commitWidth"
        />
        <span>{{ widthLabel }}</span>
      </label>
      </el-tooltip>
      <el-tooltip :content="t('projects.removeBlock')" placement="top"><el-button size="small" circle text type="danger" :aria-label="t('projects.removeBlock')" @pointerdown.prevent @click.stop="remove"><el-icon><Delete /></el-icon></el-button></el-tooltip>
    </div>

    <el-dialog v-model="detailsOpen" :title="t('editor.detailTitle')" width="min(800px, 92vw)" append-to-body destroy-on-close>
      <div v-if="detailsLoading" class="inspiration-detail-state" role="status">{{ t('common.loading') }}</div>
      <div v-else-if="detailsFailed" class="inspiration-detail-state is-error" role="alert">{{ t('projects.inspirationLoadFailed') }}</div>
      <div v-else-if="record" class="inspiration-details">
        <div class="inspiration-detail-image"><img v-if="url" :src="url" :alt="record.file_name" /></div>
        <div class="inspiration-detail-content">
          <h3>{{ record.file_name }}</h3>
          <div v-if="record.tag_names?.length" class="inspiration-detail-row">
            <span>{{ t('editor.tags') }}</span>
            <div class="inspiration-detail-tags"><el-tag v-for="name in record.tag_names" :key="name" effect="plain" size="small">{{ name }}</el-tag></div>
          </div>
          <div v-if="imageDimensions" class="inspiration-detail-row"><span>{{ t('projects.inspirationDimensions') }}</span><strong>{{ imageDimensions }} px</strong></div>
          <div class="inspiration-detail-row"><span>{{ t('projects.inspirationCreated') }}</span><strong>{{ formatDate(record.created_at) }}</strong></div>
          <el-button type="primary" class="inspiration-edit-button" @click="openEditPage"><el-icon><Edit /></el-icon>{{ t('editor.edit') }}</el-button>
        </div>
      </div>
    </el-dialog>
    <ProjectImageAnchorDialog v-model="anchorEditorOpen" :inspiration-id="inspirationID" @updated="applyAnchorRecord" />
  </NodeViewWrapper>
</template>

<style scoped>
/* 界面表面与控件使用全局主题令牌；图片、文档和用户自选封面颜色保持原数据。 */
.project-resource-node { position: relative; box-sizing: border-box; display: inline-block; max-width: calc(100% - 12px); margin: 8px; vertical-align: top; outline: none; cursor: grab; transition: width 150ms ease; }
.project-resource-node:active { cursor: grabbing; }
.project-resource-node.is-readonly { cursor: pointer; }
.project-resource-node.is-selected .project-resource-frame { outline: 2px solid var(--accent); outline-offset: 2px; }
.project-resource-frame { display: grid; min-height: 80px; margin: 0; overflow: hidden; justify-items: center; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--surface-muted); cursor: inherit; aspect-ratio: 4 / 3; }
.project-resource-frame :deep(.thumbnail-frame) { width: 100%; height: 100%; aspect-ratio: auto; border: 0; border-radius: 0; box-shadow: none; background: transparent; }
.resource-placeholder { align-self: center; padding: 20px; color: var(--muted); font-size: 12px; text-align: center; }
.resource-controls { position: absolute; top: -8px; right: 0; transform: translateY(-100%); z-index: 12; display: flex; flex-wrap: wrap; width: max-content; max-width: calc(100vw - 24px); min-height: 34px; align-items: center; gap: 8px; padding: 3px 8px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--surface-overlay); box-shadow: var(--shadow); cursor: default; }
.resource-controls .el-button { width: 28px; height: 28px; margin: 0; padding: 4px; }
.resource-size-presets { display: flex; width: 100%; align-items: center; justify-content: center; gap: 8px; }
.resource-size-presets .el-button { width: auto; padding: 0 12px; font-size: 12px; flex: 0 0 auto; }
.resource-width { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; }
.resource-width input { width: 110px; margin: 0; accent-color: var(--accent); cursor: ew-resize; touch-action: pan-y; }
.resource-width > span { min-width: 34px; text-align: right; }
.inspiration-details { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(220px, .8fr); gap: 20px; align-items: start; }
.inspiration-detail-image { display: grid; min-height: 220px; max-height: 65vh; place-items: center; overflow: hidden; border-radius: var(--radius-control); background: var(--surface-muted); }
.inspiration-detail-image img { display: block; max-width: 100%; max-height: 65vh; object-fit: contain; }
.inspiration-detail-content { display: grid; align-content: start; gap: 16px; min-width: 0; }
.inspiration-detail-content h3 { margin: 0; overflow-wrap: anywhere; color: var(--ink); font-size: 15px; }
.inspiration-detail-row { display: grid; gap: 8px; color: var(--muted); font-size: 12px; }
.inspiration-detail-row strong { color: var(--ink); font-weight: 500; }
.inspiration-detail-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.inspiration-edit-button { justify-self: start; margin-top: 4px; }
.inspiration-detail-state { padding: 44px 12px; color: var(--muted); text-align: center; }
.inspiration-detail-state.is-error { color: var(--danger); }
@media (max-width: 768px) {
  /* 资源条与底部编辑工具栏错层，44px 操作区域无需挤入图片自身宽度。 */
  .resource-controls { position: fixed; width: auto; transform: none; inset: auto 12px calc(var(--project-keyboard-bottom, 0px) + 64px + env(safe-area-inset-bottom)); min-height: 54px; justify-content: center; gap: 8px; padding: 4px; }
  .resource-controls .el-button { width: 44px; height: 44px; min-height: 44px; flex: 0 0 44px; }
  .resource-size-presets .el-button { width: auto; flex: 0 0 auto; padding: 0 12px; }
  .resource-width { min-height: 44px; }
  .resource-width input { width: 88px; height: 44px; }
  .inspiration-details { grid-template-columns: 1fr; gap: 16px; }
  .inspiration-detail-image { min-height: 150px; }
}
.is-touch-dragging { outline: 3px dashed var(--accent); opacity: .7; }
</style>
