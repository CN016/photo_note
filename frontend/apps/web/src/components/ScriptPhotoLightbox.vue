<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Close } from '@element-plus/icons-vue'
import { api } from '../api/client'
import { inspirationImageVersion, loadDetailImage } from '../images/detailImages'
import { clampFullscreenFrame, fullscreenPinchFrame, panFullscreenFrame, zoomFullscreenAt, type FullscreenFrame, type PinchPoints, type ZoomRect } from '../images/pinchZoom'
import type { ProjectScriptImage } from '../scripts/projectScriptData'

const props = defineProps<{
  open: boolean
  item: ProjectScriptImage | null
  number: number
  projectId: string
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n({ useScope: 'global' })
const stage = ref<HTMLElement | null>(null)
const url = ref('')
const loading = ref(false)
const failed = ref(false)
const imageSize = ref<{ width: number; height: number } | null>(null)
const source = ref<ZoomRect | null>(null)
const box = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const frame = ref<FullscreenFrame>({ scale: 1, x: 0, y: 0 })
const pointers = new Map<number, { x: number; y: number }>()
let pinchStart: { frame: FullscreenFrame; start: PinchPoints } | null = null
let panStart: { frame: FullscreenFrame; pointerId: number; startX: number; startY: number } | null = null
let requestVersion = 0
let previousOverflow = ''
const numberLabel = computed(() => String(props.number).padStart(2, '0'))
const title = computed(() => props.item?.fileName || t('scripts.image'))
const previewLabel = computed(() => t('scripts.photoPreviewLabel', { number: numberLabel.value, name: title.value }))
const sourceKey = computed(() => {
  if (!props.open || !props.item) return ''
  return props.item.record ? `inspiration:${props.item.record.business_id}` : `attachment:${props.item.storekey ?? ''}`
})
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight })

/** 按当前视口和原图尺寸把完整图片居中放入查看区，上方为标题和关闭按钮留出空间。 */
function fitImage(): void {
  const element = stage.value
  const size = imageSize.value
  if (!element || !size) {
    source.value = null
    box.value = null
    return
  }
  const bounds = element.getBoundingClientRect()
  const topInset = Math.max(66, 44 + (Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue('--safe-top') || '0', 10) || 0))
  const horizontalPadding = 12
  const bottomPadding = 20
  const availableWidth = Math.max(1, bounds.width - horizontalPadding * 2)
  const availableHeight = Math.max(1, bounds.height - topInset - bottomPadding)
  const scale = Math.min(availableWidth / Math.max(1, size.width), availableHeight / Math.max(1, size.height))
  const width = Math.max(1, size.width * scale)
  const height = Math.max(1, size.height * scale)
  const left = bounds.left + (bounds.width - width) / 2
  const top = bounds.top + topInset + (availableHeight - height) / 2
  source.value = { left, top, width, height }
  box.value = { left: bounds.left + (bounds.width - width) / 2 - bounds.left, top: top - bounds.top, width, height }
  frame.value = { scale: 1, x: 0, y: 0 }
}

/** 关闭时立即释放当前对象地址、终止未完成读取并恢复页面滚动。 */
function clearPreview(): void {
  requestVersion += 1
  pointers.clear()
  pinchStart = null
  panStart = null
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = ''
  loading.value = false
  failed.value = false
  imageSize.value = null
  source.value = null
  box.value = null
  frame.value = { scale: 1, x: 0, y: 0 }
}

/** 加载当前照片的原始工作图或项目附件，再按原图宽高计算完整显示区域。 */
async function loadPreview(): Promise<void> {
  clearPreview()
  if (!props.open || !props.item) return
  const version = requestVersion
  loading.value = true
  try {
    const blob = props.item.record
      ? await loadDetailImage(props.item.record.image_key, inspirationImageVersion(props.item.record))
      : await api.projectAttachmentContent(props.projectId, props.item.storekey ?? '')
    if (version !== requestVersion) return
    const objectUrl = URL.createObjectURL(blob)
    url.value = objectUrl
    const image = new Image()
    image.src = objectUrl
    await image.decode()
    if (version !== requestVersion) return
    imageSize.value = { width: image.naturalWidth || 1, height: image.naturalHeight || 1 }
    loading.value = false
    await nextTick()
    fitImage()
  } catch {
    if (version === requestVersion) {
      loading.value = false
      failed.value = true
    }
  }
}

function close(): void { emit('close') }

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.open) close()
}

/** 记录当前活动指针；第二根手指出现时从当前查看帧开始双指缩放。 */
function onPointerDown(event: PointerEvent): void {
  if (!props.open || event.button > 0) return
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size === 2) {
    const [first, second] = [...pointers.values()]
    pinchStart = { frame: { ...frame.value }, start: { distance: Math.hypot(first.x - second.x, first.y - second.y), x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 } }
    panStart = null
  } else if (pointers.size === 1 && frame.value.scale > 1) {
    panStart = { frame: { ...frame.value }, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY }
  }
}

/** 双指更新缩放与中心，单指只在已放大时平移；缩放始终围绕图片基准区域计算。 */
function onPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId) || !source.value) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size >= 2 && pinchStart) {
    const [first, second] = [...pointers.values()]
    const current: PinchPoints = { distance: Math.hypot(first.x - second.x, first.y - second.y), x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
    frame.value = fullscreenPinchFrame(source.value, viewport(), pinchStart.frame, pinchStart.start, current)
    return
  }
  if (pointers.size === 1 && panStart?.pointerId === event.pointerId) {
    frame.value = panFullscreenFrame(source.value, viewport(), panStart.frame, event.clientX - panStart.startX, event.clientY - panStart.startY)
  }
}

/** 抬起一指后重新计算剩余指针的平移起点，避免画面瞬移。 */
function onPointerEnd(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinchStart = null
  if (pointers.size === 1) {
    const [remaining] = [...pointers.entries()]
    panStart = remaining && frame.value.scale > 1 ? { frame: { ...frame.value }, pointerId: remaining[0], startX: remaining[1].x, startY: remaining[1].y } : null
  } else {
    panStart = null
  }
}

/** 桌面滚轮围绕指针缩放；与触控双指使用同一套边界限制。 */
function onWheel(event: WheelEvent): void {
  if (!source.value) return
  const nextScale = Math.min(8, Math.max(1, frame.value.scale * Math.exp(-event.deltaY * 0.002)))
  frame.value = zoomFullscreenAt(source.value, viewport(), frame.value, event.clientX, event.clientY, nextScale)
}

function onResize(): void {
  if (props.open) fitImage()
}

watch(sourceKey, () => { void loadPreview() })
watch(() => props.open, async open => {
  if (open) {
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    await nextTick()
    fitImage()
  } else {
    document.body.style.overflow = previousOverflow
  }
}, { immediate: true })
onMounted(() => {
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onKeydown)
  if (document.body.style.overflow === 'hidden') document.body.style.overflow = previousOverflow
  clearPreview()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="script-photo-viewer">
      <div v-if="open" class="script-photo-viewer" role="dialog" aria-modal="true" :aria-label="previewLabel">
        <div
          ref="stage"
          class="script-photo-viewer-stage"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerEnd"
          @pointercancel="onPointerEnd"
          @wheel.prevent="onWheel"
        >
          <img
            v-if="url && box"
            class="script-photo-viewer-image"
            :src="url"
            :alt="title"
            :style="{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.scale})` }"
            draggable="false"
          />
          <span v-if="loading" class="script-photo-viewer-state" role="status">{{ t('scripts.loadingImage') }}</span>
          <span v-else-if="failed" class="script-photo-viewer-state" role="alert">{{ t('scripts.imageUnavailable') }}</span>
        </div>
        <header class="script-photo-viewer-toolbar">
          <span class="script-photo-viewer-number" aria-hidden="true">{{ numberLabel }}</span>
          <strong>{{ title }}</strong>
          <button type="button" class="script-photo-viewer-close" :aria-label="t('common.close')" @click="close"><el-icon aria-hidden="true"><Close /></el-icon></button>
        </header>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.script-photo-viewer { position: fixed; z-index: 2800; inset: 0; overflow: hidden; background: #08080d; color: #f8f8fb; }
.script-photo-viewer-stage { position: absolute; inset: 0; overflow: hidden; touch-action: none; -webkit-user-select: none; user-select: none; }
.script-photo-viewer-image { position: absolute; display: block; max-width: none; max-height: none; object-fit: contain; transform-origin: center center; will-change: transform; -webkit-user-drag: none; }
.script-photo-viewer-toolbar { position: absolute; z-index: 2; top: 0; right: 0; left: 0; display: grid; grid-template-columns: 40px minmax(0, 1fr) 44px; align-items: center; gap: 8px; padding: calc(env(safe-area-inset-top) + 10px) max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left)); background: linear-gradient(180deg, rgb(8 8 13 / 76%), transparent); pointer-events: none; }
.script-photo-viewer-toolbar > * { pointer-events: auto; }
.script-photo-viewer-toolbar strong { min-width: 0; overflow: hidden; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.script-photo-viewer-number { display: inline-flex; min-height: 28px; align-items: center; justify-content: center; border: 1px solid rgb(255 255 255 / 22%); border-radius: 999px; background: rgb(255 255 255 / 10%); font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 600; }
.script-photo-viewer-close { display: grid; width: 44px; height: 44px; place-items: center; padding: 0; border: 1px solid rgb(255 255 255 / 22%); border-radius: 50%; background: rgb(255 255 255 / 12%); color: #fff; cursor: pointer; font-size: 20px; }
.script-photo-viewer-close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.script-photo-viewer-state { position: absolute; top: 50%; left: 50%; color: rgb(255 255 255 / 74%); font-size: 13px; transform: translate(-50%, -50%); }
.script-photo-viewer-enter-active, .script-photo-viewer-leave-active { transition: opacity .18s ease; }
.script-photo-viewer-enter-from, .script-photo-viewer-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .script-photo-viewer-enter-active, .script-photo-viewer-leave-active { transition: none; } }
</style>
