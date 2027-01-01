<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Aim, Delete } from '@element-plus/icons-vue'
import { api } from '../../api/client'
import type { InspirationRecord } from '../../api/types'
import { anchorToView, clampUnit, parseEditorDocument, viewToSource, type EditorDocument, type ImageAnchor } from '../../../../../packages/editor-core/src'
import { decodeImagePreview, releaseCanvas, renderDocumentPreview } from '../../../../../packages/image-processing/src'
import ImageAnchorMarker from '../../components/ImageAnchorMarker.vue'
import { anchorNoteTitle } from '../../views/editorAnchorLayout'

/**
 * 项目笔记中的图片锚点标注：直接点击大图落点并填写文字，写入灵感图自身的锚点数据，
 * 与图库、拍摄脚本预览共用同一份坐标语义。裁切和旋转先渲染到同一画布再交互，避免坐标分叉。
 */
const props = defineProps<{ modelValue: boolean; inspirationId: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; updated: [record: InspirationRecord] }>()
const { t } = useI18n({ useScope: 'global' })
const opened = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})
const loading = ref(false)
const failed = ref(false)
const saving = ref(false)
const record = ref<InspirationRecord | null>(null)
const documentData = ref<EditorDocument | null>(null)
const imageURL = ref('')
const errorKey = ref('')
const draft = ref<{ id: string | null; x: number; y: number; note: string } | null>(null)
const noteInput = ref<{ focus: () => void } | null>(null)
let requestVersion = 0

const visibleAnchors = computed(() => {
  const doc = documentData.value
  if (!doc) return []
  return doc.anchors.flatMap((anchor, index) => {
    const point = anchorToView(anchor, doc)
    return point.visible ? [{ ...anchor, index, viewX: point.x, viewY: point.y, title: anchorNoteTitle(anchor.note) }] : []
  })
})
const draftView = computed(() => {
  const doc = documentData.value
  const current = draft.value
  if (!doc || !current) return null
  const point = anchorToView(current, doc)
  return { x: point.x, y: point.y, title: anchorNoteTitle(current.note), visible: point.visible }
})

function releaseImage(): void {
  if (imageURL.value) URL.revokeObjectURL(imageURL.value)
  imageURL.value = ''
}

/** 每次打开都从服务端取最新锚点和图片，关闭时让仍在进行的请求与解码结果失效。 */
async function load(): Promise<void> {
  const version = ++requestVersion
  loading.value = true
  failed.value = false
  errorKey.value = ''
  draft.value = null
  record.value = null
  documentData.value = null
  releaseImage()
  try {
    const item = await api.inspiration(props.inspirationId)
    const source = await api.download(item.image_key)
    if (version !== requestVersion) return
    const doc = parseEditorDocument(item.data)
    let decoded: HTMLCanvasElement | null = null
    let output: HTMLCanvasElement | null = null
    let blob: Blob
    try {
      decoded = (await decodeImagePreview(source)).canvas
      if (version !== requestVersion) return
      output = renderDocumentPreview(decoded, doc)
      blob = await new Promise<Blob>((resolve, reject) => output!.toBlob(value => value ? resolve(value) : reject(new Error('image_encode_failed')), 'image/jpeg', 0.9))
    } finally {
      releaseCanvas(decoded)
      releaseCanvas(output)
    }
    if (version !== requestVersion) return
    record.value = item
    documentData.value = doc
    imageURL.value = URL.createObjectURL(blob)
  } catch {
    if (version === requestVersion) failed.value = true
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

function focusNote(): void {
  void nextTick(() => noteInput.value?.focus())
}

function addAnchor(event: MouseEvent): void {
  const doc = documentData.value
  if (!doc || saving.value) return
  const stage = event.currentTarget as HTMLElement
  const bounds = stage.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return
  const point = {
    x: clampUnit((event.clientX - bounds.left) / bounds.width),
    y: clampUnit((event.clientY - bounds.top) / bounds.height),
  }
  const source = viewToSource(point, doc)
  draft.value = { id: null, x: clampUnit(source.x), y: clampUnit(source.y), note: '' }
  errorKey.value = ''
  focusNote()
}

function editAnchor(anchor: ImageAnchor): void {
  if (saving.value) return
  draft.value = { id: anchor.id, x: anchor.x, y: anchor.y, note: anchor.note }
  errorKey.value = ''
  focusNote()
}

function makeAnchorId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `anchor-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** 复用统一灵感图接口保存锚点；请求失败保留输入框和已有标记，用户可以直接重试。 */
async function persist(anchors: ImageAnchor[]): Promise<boolean> {
  const current = record.value
  if (!current) return false
  saving.value = true
  errorKey.value = ''
  try {
    const updated = await api.updateInspiration(current.business_id, { ...current.data, anchors })
    record.value = updated
    documentData.value = parseEditorDocument(updated.data)
    emit('updated', updated)
    draft.value = null
    ElMessage.success(t('editor.anchorSaved'))
    return true
  } catch {
    errorKey.value = 'anchorSaveFailed'
    return false
  } finally { saving.value = false }
}

async function saveDraft(): Promise<void> {
  const doc = documentData.value
  const current = draft.value
  if (!doc || !current || saving.value) return
  const note = current.note.trim()
  if (!note) {
    errorKey.value = current.id ? 'anchorNoteRequired' : ''
    if (!current.id) draft.value = null
    return
  }
  const next: ImageAnchor = {
    ...(current.id ? doc.anchors.find(anchor => anchor.id === current.id) ?? {} : {}),
    id: current.id ?? makeAnchorId(), x: clampUnit(current.x), y: clampUnit(current.y), note,
  }
  const anchors = current.id
    ? doc.anchors.map(anchor => anchor.id === current.id ? { ...anchor, ...next } : anchor)
    : [...doc.anchors, next]
  await persist(anchors)
}

async function deleteDraft(): Promise<void> {
  const doc = documentData.value
  const current = draft.value
  if (!doc || !current?.id || saving.value) return
  await persist(doc.anchors.filter(anchor => anchor.id !== current.id))
}

function closeDraft(): void {
  draft.value = null
  errorKey.value = ''
}

function handleClosed(): void {
  requestVersion += 1
  loading.value = false
  failed.value = false
  releaseImage()
  record.value = null
  documentData.value = null
  draft.value = null
  errorKey.value = ''
}

watch([() => props.modelValue, () => props.inspirationId], ([open]) => {
  if (open) void load()
  else if (imageURL.value) releaseImage()
})
onBeforeUnmount(() => { requestVersion += 1; releaseImage() })
</script>

<template>
  <el-dialog
    v-model="opened"
    :title="t('editor.anchors')"
    width="min(860px, calc(100vw - 24px))"
    append-to-body
    destroy-on-close
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @closed="handleClosed"
  >
    <div class="anchor-dialog-body">
      <p class="anchor-dialog-hint">{{ t('editor.anchorEmpty') }}</p>
      <div v-if="loading" class="anchor-dialog-state" role="status"><span class="loading-dot" aria-hidden="true" />{{ t('common.loading') }}</div>
      <div v-else-if="failed" class="anchor-dialog-state is-error">
        <p>{{ t('projects.imageLoadFailed') }}</p>
        <el-button @click="load">{{ t('common.retry') }}</el-button>
      </div>
      <div v-else-if="imageURL" class="anchor-dialog-image-wrap">
        <div class="anchor-dialog-image" @click="addAnchor">
          <img :src="imageURL" :alt="record?.file_name || t('editor.anchors')" draggable="false" />
          <button
            v-for="anchor in visibleAnchors"
            :key="anchor.id"
            type="button"
            class="anchor-dialog-pin"
            :class="{ 'is-selected': draft?.id === anchor.id }"
            :style="{ left: `${anchor.viewX * 100}%`, top: `${anchor.viewY * 100}%` }"
            :aria-label="t('editor.anchorLabel', { number: anchor.index + 1, note: anchor.note })"
            @click.stop="editAnchor(anchor)"
          >
            <ImageAnchorMarker interactive />
            <span class="anchor-dialog-pin-title">{{ anchor.title }}</span>
          </button>
          <span
            v-if="draftView?.visible"
            class="anchor-dialog-pin is-draft"
            :style="{ left: `${draftView.x * 100}%`, top: `${draftView.y * 100}%` }"
            aria-hidden="true"
            @click.stop
          >
            <ImageAnchorMarker />
            <span v-if="draftView.title" class="anchor-dialog-pin-title">{{ draftView.title }}</span>
            <span v-else class="anchor-dialog-draft-rule" />
          </span>
        </div>
      </div>
    </div>
    <div v-if="draft" class="anchor-dialog-editor">
      <el-input
        ref="noteInput"
        v-model="draft.note"
        type="textarea"
        :autosize="{ minRows: 2, maxRows: 5 }"
        maxlength="500"
        :placeholder="t('editor.anchorPlaceholder')"
        :aria-label="t('editor.anchorEdit')"
        @keydown.ctrl.enter.prevent="saveDraft"
        @keydown.meta.enter.prevent="saveDraft"
      />
      <p v-if="errorKey" class="anchor-dialog-error" role="alert">{{ t(`editor.${errorKey}`) }}</p>
    </div>
    <template #footer>
      <div class="anchor-dialog-actions">
        <template v-if="draft">
          <el-button v-if="draft.id" type="danger" plain :icon="Delete" :loading="saving" @click="deleteDraft">{{ t('editor.anchorDelete') }}</el-button>
          <el-button @click="closeDraft">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" :icon="Aim" :loading="saving" @click="saveDraft">{{ t('editor.anchorSave') }}</el-button>
        </template>
        <el-button v-else @click="opened = false">{{ t('common.close') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.anchor-dialog-body { display: grid; min-height: 160px; gap: 10px; }
.anchor-dialog-hint { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.anchor-dialog-state { display: grid; min-height: 180px; justify-items: center; align-content: center; gap: 10px; color: var(--muted); text-align: center; }
.anchor-dialog-state.is-error { color: var(--danger); }
.anchor-dialog-state p { margin: 0; }
.anchor-dialog-image-wrap { display: grid; min-height: 120px; justify-items: center; align-content: center; overflow: auto; border-radius: var(--radius-control); background: var(--surface-muted); }
.anchor-dialog-image { position: relative; display: inline-block; max-width: 100%; line-height: 0; cursor: crosshair; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.anchor-dialog-image > img { display: block; width: auto; height: auto; max-width: 100%; max-height: 62vh; object-fit: contain; -webkit-user-drag: none; }
.anchor-dialog-pin { position: absolute; z-index: 2; display: grid; width: 30px; height: 30px; place-items: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #fff; cursor: pointer; transform: translate(-50%, -50%); }
.anchor-dialog-pin.is-draft, .anchor-dialog-pin.is-selected { z-index: 3; }
.anchor-dialog-pin.is-selected { outline: 2px solid var(--accent); outline-offset: 2px; background: color-mix(in srgb, var(--accent) 18%, transparent); }
.anchor-dialog-pin-title { position: absolute; top: 50%; left: 20px; width: max-content; max-width: min(240px, 34vw); padding: 2px 5px; border-radius: 4px; background: rgb(0 0 0 / 58%); color: #fff; font-size: 11px; font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; text-align: left; transform: translateY(-50%); }
.anchor-dialog-pin.is-draft .anchor-dialog-pin-title { pointer-events: none; }
.anchor-dialog-pin-title::after { position: absolute; right: 5px; bottom: 1px; left: 5px; height: 1px; background: #f3e600; content: ''; }
.anchor-dialog-draft-rule { position: absolute; top: 50%; left: 20px; width: 22px; height: 2px; border-radius: 999px; background: #f3e600; pointer-events: none; }
.anchor-dialog-editor { display: grid; gap: 6px; margin-top: 12px; }
.anchor-dialog-error { margin: 0; color: var(--danger); font-size: 12px; line-height: 1.5; }
.anchor-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.anchor-dialog-actions :deep(.el-button) { margin: 0; }
@media (max-width: 600px) {
  .anchor-dialog-pin { width: 40px; height: 40px; }
  .anchor-dialog-pin-title { left: 25px; max-width: 42vw; font-size: 10px; }
  .anchor-dialog-image > img { max-height: 52vh; }
  .anchor-dialog-actions { justify-content: center; }
  .anchor-dialog-actions :deep(.el-button) { min-height: 44px; }
}
</style>
