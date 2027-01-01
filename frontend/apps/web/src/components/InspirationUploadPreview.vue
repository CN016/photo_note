<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, ArrowRight, Close } from '@element-plus/icons-vue'
import { pagerSwipeDirection, SWIPE_HELD_STILL_MS } from '../swipeSensitivity'

/** 已选待上传图片的最小展示信息；预览只读取本地上传条目，不请求服务端。 */
interface UploadPreviewItem {
  id: number
  previewUrl: string
  file: { name?: string }
}

const props = defineProps<{
  items: UploadPreviewItem[]
  startId: number
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const currentId = ref(props.startId)
const direction = ref<'' | 'next' | 'prev'>('')
const dragging = ref(false)
const dragX = ref(0)
const closeButton = ref<HTMLButtonElement | null>(null)
let previousBodyOverflow = ''
let tracking = false
let horizontal = false
let startX = 0
let startY = 0
let lastX = 0
let lastTime = 0
let velocity = 0

const currentIndex = computed(() => props.items.findIndex(item => item.id === currentId.value))
const current = computed(() => props.items[currentIndex.value])

/** 条目被移除或结果被清理时，自动落到相邻图片；全部消失则关闭预览。 */
watch(() => props.items.map(item => item.id), () => {
  if (current.value) return
  const fallback = props.items[Math.min(Math.max(currentIndex.value, 0), props.items.length - 1)]
  if (fallback) currentId.value = fallback.id
  else emit('close')
})

/** 切换到相邻图片；首尾不循环，与按钮禁用状态一致。 */
function move(step: -1 | 1): void {
  const next = props.items[currentIndex.value + step]
  if (!next) return
  direction.value = step > 0 ? 'next' : 'prev'
  currentId.value = next.id
  dragX.value = 0
}

/** 单指横向拖动超过阈值才切换；纵向滑动不占用，按钮区域不开始拖拽。 */
function onTouchStart(event: TouchEvent): void {
  if (event.touches.length !== 1 || (event.target as HTMLElement | null)?.closest('button')) return
  const touch = event.touches[0]
  if (!touch) return
  tracking = true
  horizontal = false
  startX = touch.clientX
  startY = touch.clientY
  lastX = touch.clientX
  lastTime = performance.now()
  velocity = 0
  dragX.value = 0
  dragging.value = true
}

function onTouchMove(event: TouchEvent): void {
  if (!tracking || event.touches.length !== 1) return
  const touch = event.touches[0]
  if (!touch) return
  const deltaX = touch.clientX - startX
  const deltaY = touch.clientY - startY
  if (!horizontal) {
    if (Math.abs(deltaX) < 10) return
    if (Math.abs(deltaX) <= Math.abs(deltaY)) {
      tracking = false
      dragging.value = false
      dragX.value = 0
      return
    }
    horizontal = true
  }
  event.preventDefault()
  // 记录最近一次移动速度，用于识别轻扫；停住不动超过阈值时松手不会按旧速度切换。
  const now = performance.now()
  velocity = (touch.clientX - lastX) / Math.max(1, now - lastTime)
  lastX = touch.clientX
  lastTime = now
  const limit = Math.max(120, window.innerWidth * .9)
  dragX.value = Math.max(-limit, Math.min(limit, deltaX))
}

function onTouchEnd(): void {
  if (!tracking) return
  const deltaX = dragX.value
  const heldStill = performance.now() - lastTime > SWIPE_HELD_STILL_MS
  tracking = false
  dragging.value = false
  dragX.value = 0
  // 与图库详情、日历共用灵敏度：轻轻短划达到共享阈值即可切换，首尾仍由 move 不循环兜底。
  const direction = horizontal ? pagerSwipeDirection(deltaX, window.innerWidth, heldStill ? 0 : velocity) : 0
  if (direction) move(direction)
  horizontal = false
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') { emit('close'); return }
  if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); return }
  if (event.key === 'ArrowRight') { event.preventDefault(); move(1) }
}

onMounted(() => {
  previousBodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  window.addEventListener('keydown', onKeydown)
  void nextTick(() => closeButton.value?.focus({ preventScroll: true }))
})

onBeforeUnmount(() => {
  document.body.style.overflow = previousBodyOverflow
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div class="upload-preview-overlay" role="dialog" aria-modal="true" :aria-label="t('inspirationUpload.previewDialogLabel')">
      <header class="upload-preview-bar">
        <button ref="closeButton" type="button" class="upload-preview-icon-button" :aria-label="t('inspirationUpload.previewClose')" @click="emit('close')">
          <el-icon aria-hidden="true"><Close /></el-icon>
        </button>
        <div class="upload-preview-heading">
          <strong>{{ current?.file.name || '' }}</strong>
          <span aria-live="polite">{{ t('inspirationUpload.previewCounter', { current: Math.max(1, currentIndex + 1), total: items.length }) }}</span>
        </div>
        <span class="upload-preview-spacer" aria-hidden="true" />
      </header>
      <div class="upload-preview-stage" @touchstart.passive="onTouchStart" @touchmove="onTouchMove" @touchend="onTouchEnd" @touchcancel="onTouchEnd">
        <button v-if="currentIndex > 0" type="button" class="upload-preview-nav is-prev" :aria-label="t('inspirationUpload.previewPrevious')" @click="move(-1)">
          <el-icon aria-hidden="true"><ArrowLeft /></el-icon>
        </button>
        <img
          v-if="current"
          :key="current.id"
          :src="current.previewUrl"
          :alt="current.file.name || t('inspirationUpload.previewDialogLabel')"
          class="upload-preview-image"
          :class="direction ? `is-enter-${direction}` : ''"
          :style="dragging ? { transform: `translate3d(${dragX}px, 0, 0)` } : undefined"
          draggable="false"
          @dragstart.prevent
        />
        <button v-if="currentIndex < items.length - 1" type="button" class="upload-preview-nav is-next" :aria-label="t('inspirationUpload.previewNext')" @click="move(1)">
          <el-icon aria-hidden="true"><ArrowRight /></el-icon>
        </button>
      </div>
      <footer class="upload-preview-footer">
        <span v-if="items.length > 1">{{ t('inspirationUpload.previewSwipeHint') }}</span>
      </footer>
    </div>
  </Teleport>
</template>

<style scoped>
/* 全屏只渲染一个当前图片节点，左右滑入动画也只作用于新节点，避免双图叠加和残影。 */
.upload-preview-overlay { position: fixed; z-index: 3200; inset: 0; display: flex; min-height: 100dvh; flex-direction: column; background: #0b0d10; color: #fff; }
.upload-preview-bar { display: flex; min-height: 64px; align-items: center; gap: 12px; padding: max(8px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 8px max(12px, env(safe-area-inset-left)); background: linear-gradient(180deg, rgb(0 0 0 / 58%), transparent); }
.upload-preview-icon-button, .upload-preview-nav { display: grid; width: 44px; height: 44px; flex: 0 0 auto; place-items: center; padding: 0; border: 1px solid rgb(255 255 255 / 24%); border-radius: 50%; background: rgb(255 255 255 / 10%); color: #fff; font-size: 21px; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.upload-preview-icon-button:hover, .upload-preview-nav:hover { background: rgb(255 255 255 / 20%); }
.upload-preview-icon-button:focus-visible, .upload-preview-nav:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.upload-preview-heading { display: grid; min-width: 0; flex: 1 1 auto; justify-items: center; gap: 3px; text-align: center; }
.upload-preview-heading strong { max-width: 100%; overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.upload-preview-heading span { color: rgb(255 255 255 / 70%); font-size: 12px; font-variant-numeric: tabular-nums; }
.upload-preview-spacer { width: 44px; flex: 0 0 auto; }
.upload-preview-stage { position: relative; display: flex; min-height: 0; flex: 1 1 auto; align-items: center; justify-content: center; overflow: hidden; padding: 8px 0; touch-action: none; }
.upload-preview-image { display: block; max-width: 100%; max-height: 100%; object-fit: contain; pointer-events: none; user-select: none; transition: transform .18s ease; }
.upload-preview-image.is-enter-next { animation: upload-preview-enter-next .22s cubic-bezier(.2, .75, .25, 1); }
.upload-preview-image.is-enter-prev { animation: upload-preview-enter-prev .22s cubic-bezier(.2, .75, .25, 1); }
@keyframes upload-preview-enter-next { from { opacity: .72; transform: translateX(34px) scale(.985); } to { opacity: 1; transform: translateX(0) scale(1); } }
@keyframes upload-preview-enter-prev { from { opacity: .72; transform: translateX(-34px) scale(.985); } to { opacity: 1; transform: translateX(0) scale(1); } }
.upload-preview-nav { position: absolute; z-index: 2; top: 50%; background: rgb(18 20 24 / 48%); transform: translateY(-50%); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); }
.upload-preview-nav.is-prev { left: max(10px, env(safe-area-inset-left)); }
.upload-preview-nav.is-next { right: max(10px, env(safe-area-inset-right)); }
.upload-preview-footer { display: grid; min-height: 44px; place-items: center; padding: 6px 16px max(10px, env(safe-area-inset-bottom)); color: rgb(255 255 255 / 62%); font-size: 12px; }
@media (prefers-reduced-motion: reduce) {
  .upload-preview-image { transition: none; }
  .upload-preview-image.is-enter-next, .upload-preview-image.is-enter-prev { animation: none; }
}
</style>
