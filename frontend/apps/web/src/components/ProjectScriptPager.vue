<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ProjectScriptBlock from './ProjectScriptBlock.vue'
import type { ProjectScriptImage } from '../scripts/projectScriptData'
import { loadThumbnail } from '../images/thumbnails'
import {
  DEFAULT_PROJECT_SCRIPT_LAYOUT,
  PINCH_LAYOUT_ZOOM_IN_RATIO,
  PINCH_LAYOUT_ZOOM_OUT_RATIO,
  PROJECT_SCRIPT_LAYOUTS,
  PROJECT_SCRIPT_PAGE_GAP,
  SWIPE_PAGE_MIN_START_PX,
  clampProjectScriptPage,
  nextProjectScriptLayoutForPinch,
  projectScriptDragOffset,
  projectScriptLayout,
  projectScriptPageAfterSwipe,
  projectScriptPageCount,
  projectScriptPageForFirstItem,
  projectScriptPageItems,
} from '../projects/projectScriptLayout'

/**
 * 策划脚本模块：固定高度，按 1x2 / 2x2 / 3x3 矩阵排版成可左右滑动的页面。
 * 单指横向拖动 1:1 跟随手势并吸附翻页；双指捏合只重排矩阵，始终保持模块外框高度不变。
 * 当前页与相邻页提前挂载并预取缩略图，保证开始翻页时下一页已经准备好。
 */
const props = defineProps<{
  items: ProjectScriptImage[]
  projectId: string
  editMode: boolean
  overrideCompleted?: boolean
  completionBusyIndex?: number | null
}>()
const emit = defineEmits<{
  'open-image': [index: number]
  'toggle-completion': [index: number]
  'update-note': [item: ProjectScriptImage, html: string]
  'update-anchor': [item: ProjectScriptImage, rawIndex: number, note: string]
  'commit-text': [item: ProjectScriptImage]
}>()
const { t } = useI18n({ useScope: 'global' })
const viewport = ref<HTMLElement | null>(null)
const layoutIndex = ref(DEFAULT_PROJECT_SCRIPT_LAYOUT)
const currentPage = ref(0)
const viewportWidth = ref(0)
const dragOffset = ref(0)
const dragging = ref(false)
const animatePage = ref(true)
const suppressClickUntil = ref(0)
const pointers = new Map<number, { x: number; y: number }>()
const ignoredPointers = new Set<number>()
let swipe: { id: number; startX: number; startY: number; lastX: number; lastY: number; lastTime: number; velocity: number; rawDeltaX: number; active: boolean; cancelled: boolean } | null = null
let pinchBaseDistance = 0
let pinching = false
let resizeObserver: ResizeObserver | null = null

const layout = computed(() => projectScriptLayout(layoutIndex.value))
const pageCount = computed(() => projectScriptPageCount(props.items.length, layoutIndex.value))
const pageNumbers = computed(() => Array.from({ length: pageCount.value }, (_value, index) => index))
const trackStyle = computed(() => ({
  transform: `translate3d(${-(currentPage.value * (viewportWidth.value + PROJECT_SCRIPT_PAGE_GAP)) + dragOffset.value}px, 0, 0)`,
}))
const pageGridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${layout.value.columns}, minmax(0, 1fr))`,
  gridTemplateRows: `repeat(${layout.value.rows}, minmax(0, 1fr))`,
}))

function pageStart(pageIndex: number): number {
  return pageIndex * layout.value.perPage
}

function pageItems(pageIndex: number): ProjectScriptImage[] {
  return projectScriptPageItems(props.items, pageIndex, layoutIndex.value)
}

/** 只挂载当前页和相邻页；远页保留占位，避免一次解码大量图片。 */
function isMountedPage(pageIndex: number): boolean {
  return Math.abs(pageIndex - currentPage.value) <= 1
}

/** 预热指定页的缩略图；与卡片使用的缓存键一致，命中后不重复请求。 */
function preloadPage(pageIndex: number): void {
  if (pageIndex < 0 || pageIndex >= pageCount.value) return
  for (const item of pageItems(pageIndex)) {
    if (!item.record) continue
    void loadThumbnail(item.record.image_key, item.record.file_hash || '').catch(() => { /* 失败交给卡片显示占位 */ })
  }
}

function preloadAroundPage(): void {
  preloadPage(currentPage.value)
  preloadPage(currentPage.value + 1)
  preloadPage(currentPage.value - 1)
}

function suppressClicksBriefly(): void {
  suppressClickUntil.value = Date.now() + 420
}

/** 切换矩阵时把当前页第一张图片所在页作为新页，保持浏览位置连续。 */
function applyLayout(nextIndex: number, instant = true): void {
  const clamped = Math.max(0, Math.min(PROJECT_SCRIPT_LAYOUTS.length - 1, nextIndex))
  if (clamped === layoutIndex.value) return
  const firstItem = pageStart(currentPage.value)
  if (instant) animatePage.value = false
  layoutIndex.value = clamped
  currentPage.value = clampProjectScriptPage(projectScriptPageForFirstItem(firstItem, clamped), props.items.length, clamped)
  dragOffset.value = 0
  dragging.value = false
  swipe = null
  void nextTick(() => { animatePage.value = true; preloadAroundPage() })
}

function selectLayout(index: number): void {
  suppressClicksBriefly()
  applyLayout(index)
}

/** 添加图片后把当前页切到新条目所在页，让用户立即看到刚导入的图片块。 */
function goToItem(index: number): void {
  if (index < 0 || index >= props.items.length) return
  animatePage.value = true
  dragging.value = false
  dragOffset.value = 0
  currentPage.value = clampProjectScriptPage(projectScriptPageForFirstItem(index, layoutIndex.value), props.items.length, layoutIndex.value)
  void nextTick(() => preloadAroundPage())
}

function handleOpenImage(index: number): void {
  if (Date.now() < suppressClickUntil.value) return
  emit('open-image', index)
}

function handleToggleCompletion(index: number): void {
  if (Date.now() < suppressClickUntil.value) return
  emit('toggle-completion', index)
}

function pointerDistance(first: { x: number; y: number }, second: { x: number; y: number }): number {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

/** 只在图片、卡片空白区域开始滑动；文本和可编辑区域保留原生的选择/输入行为。 */
function shouldIgnorePointer(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('[contenteditable="true"], textarea, input, [data-pager-ignore]')) return true
  if (target.closest('.project-script-block-copy')) return true
  return false
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  // 指针 ID 在结束后可能复用；先清理上次可能未收到的结束事件，避免旧的忽略记录阻止新手势。
  ignoredPointers.delete(event.pointerId)
  const insideViewport = event.target instanceof Node && Boolean(viewport.value?.contains(event.target))
  // 第一根手指必须落在脚本视口内才开始滑动或捏合；已经滑动后，第二根手指无论落在标题、页码还是页面其他位置，
  // 都要加入捏合监听，用来打断正在进行的左右滑动。
  if (pointers.size === 0 && !insideViewport) {
    if (event.pointerType !== 'mouse') ignoredPointers.add(event.pointerId)
    return
  }
  const ignoring = shouldIgnorePointer(event.target)
  // 第一根手指落在文本/可编辑区域时保留原生编辑；但如果此时已有滑动手势，第二根手指即使落在文本/按钮上
  // 也必须加入捏合监听。
  if (ignoring && pointers.size === 0) {
    ignoredPointers.add(event.pointerId)
    return
  }
  if (!ignoring && pointers.size === 0 && ignoredPointers.size > 0) return
  if (ignoring && pointers.size > 0) ignoredPointers.delete(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size >= 2) {
    const [first, second] = [...pointers.values()]
    pinching = true
    if (swipe?.active) suppressClicksBriefly()
    swipe = null
    animatePage.value = true
    dragging.value = false
    dragOffset.value = 0
    pinchBaseDistance = Math.max(1, pointerDistance(first, second))
    suppressClicksBriefly()
    if (event.cancelable) event.preventDefault()
    return
  }
  swipe = {
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    lastTime: performance.now(),
    velocity: 0,
    rawDeltaX: 0,
    active: false,
    cancelled: false,
  }
}

function onWindowPointerMove(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return
  const point = { x: event.clientX, y: event.clientY }
  pointers.set(event.pointerId, point)
  if (pointers.size >= 2) {
    if (event.cancelable) event.preventDefault()
    const [first, second] = [...pointers.values()]
    const distance = Math.max(1, pointerDistance(first, second))
    const ratio = distance / Math.max(1, pinchBaseDistance)
    const next = ratio >= PINCH_LAYOUT_ZOOM_IN_RATIO || ratio <= PINCH_LAYOUT_ZOOM_OUT_RATIO
      ? nextProjectScriptLayoutForPinch(layoutIndex.value, ratio)
      : layoutIndex.value
    if (next !== layoutIndex.value) {
      pinchBaseDistance = distance
      suppressClicksBriefly()
      applyLayout(next)
    }
    return
  }
  if (!swipe || swipe.id !== event.pointerId || swipe.cancelled) return
  const rawDx = event.clientX - swipe.startX
  const rawDy = event.clientY - swipe.startY
  if (!swipe.active) {
    if (Math.abs(rawDx) >= SWIPE_PAGE_MIN_START_PX && Math.abs(rawDx) > Math.abs(rawDy)) {
      swipe.active = true
      dragging.value = true
      animatePage.value = true
      suppressClicksBriefly()
    } else if (Math.abs(rawDy) > 12 && Math.abs(rawDy) > Math.abs(rawDx)) {
      // 纵向手势留给页面滚动，不在本次触摸中转为翻页。
      swipe.cancelled = true
      suppressClicksBriefly()
      return
    } else {
      return
    }
  }
  if (event.cancelable) event.preventDefault()
  const now = performance.now()
  const elapsed = Math.max(1, now - swipe.lastTime)
  swipe.velocity = (event.clientX - swipe.lastX) / elapsed
  swipe.lastX = event.clientX
  swipe.lastY = event.clientY
  swipe.lastTime = now
  swipe.rawDeltaX = rawDx
  dragOffset.value = projectScriptDragOffset(currentPage.value, pageCount.value, rawDx)
}

function finishPointer(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return
  pointers.delete(event.pointerId)
  if (pointers.size < 2) pinchBaseDistance = 0
  if (pinching) suppressClicksBriefly()
  if (pointers.size >= 1) return
  pinching = false
  const activeSwipe = swipe
  swipe = null
  if (!activeSwipe) return
  if (activeSwipe.cancelled) suppressClicksBriefly()
  if (activeSwipe.active && !activeSwipe.cancelled) {
    const heldStill = performance.now() - activeSwipe.lastTime > 90
    const velocity = heldStill ? 0 : activeSwipe.velocity
    const target = projectScriptPageAfterSwipe(currentPage.value, pageCount.value, activeSwipe.rawDeltaX, viewportWidth.value, velocity)
    suppressClicksBriefly()
    animatePage.value = true
    dragging.value = false
    dragOffset.value = 0
    if (target !== currentPage.value) {
      currentPage.value = target
      preloadAroundPage()
    }
  } else {
    dragging.value = false
    dragOffset.value = 0
  }
}

function onWindowPointerUp(event: PointerEvent): void {
  finishPointer(event)
}

/** 触摸被系统取消（来电、切换应用）时立即回弹，不留下半页位移。 */
function onWindowPointerCancel(event: PointerEvent): void {
  if (swipe && swipe.active) suppressClicksBriefly()
  finishPointer(event)
}

function onWheel(event: WheelEvent): void {
  // 桌面触控板常以 Ctrl+滚轮模拟捏合；与双指矩阵手势保持同样方向。
  if (!event.ctrlKey) return
  event.preventDefault()
  const next = nextProjectScriptLayoutForPinch(layoutIndex.value, event.deltaY < 0 ? 1.2 : 0.8)
  if (next !== layoutIndex.value) selectLayout(next)
}

function pointerOnWindow(event: Event): void {
  if (!(event instanceof PointerEvent)) return
  ignoredPointers.delete(event.pointerId)
  onWindowPointerUp(event)
}

defineExpose({ goToItem })

watch(() => props.items.length, () => {
  const clamped = clampProjectScriptPage(currentPage.value, props.items.length, layoutIndex.value)
  if (clamped !== currentPage.value) currentPage.value = clamped
  preloadAroundPage()
})

watch([currentPage, layoutIndex], () => { preloadAroundPage() }, { flush: 'post' })

onMounted(() => {
  const measure = () => { viewportWidth.value = viewport.value?.clientWidth ?? 0 }
  measure()
  if (viewport.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(viewport.value)
  }
  // 在捕获阶段监听整个页面的 pointerdown：第一指仍需落在脚本视口内才开始手势，
  // 但滑动途中第二指落在页面任何位置（包括标题、页码、加号或顶栏）都能立即打断滑动并进入捏合。
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('pointermove', onWindowPointerMove, { passive: false, capture: true })
  window.addEventListener('pointerup', pointerOnWindow, true)
  window.addEventListener('pointercancel', pointerOnWindow, true)
  preloadAroundPage()
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  window.removeEventListener('pointerup', pointerOnWindow, true)
  window.removeEventListener('pointercancel', pointerOnWindow, true)
  pointers.clear()
  ignoredPointers.clear()
  swipe = null
})
</script>

<template>
  <section class="project-script-module" :aria-label="t('projectPreview.script')">
    <header class="project-script-heading">
      <h2>{{ t('projectPreview.script') }}</h2>
      <div class="project-script-tools">
        <span class="project-script-page-indicator" role="status" aria-live="polite">{{ t('projectPreview.pageIndicator', { current: currentPage + 1, total: pageCount }) }}</span>
      </div>
    </header>
    <div
      ref="viewport"
      class="project-script-viewport"
      :class="{ 'is-dragging': dragging }"
      @wheel="onWheel"
    >
      <div class="project-script-track" :class="{ 'is-dragging': dragging, 'is-instant': !animatePage }" :style="trackStyle">
        <section
          v-for="page in pageNumbers"
          :key="`${layout.key}:${page}`"
          class="project-script-page"
          :style="pageGridStyle"
          :inert="page !== currentPage"
          :aria-hidden="page !== currentPage ? 'true' : undefined"
          :aria-label="t('projectPreview.pageLabel', { current: page + 1, total: pageCount })"
        >
          <template v-if="isMountedPage(page)">
            <ProjectScriptBlock
              v-for="(item, offset) in pageItems(page)"
              :key="`${item.nodePath.join('.')}:${pageStart(page) + offset}`"
              :item="item"
              :number="pageStart(page) + offset + 1"
              :project-id="props.projectId"
              :edit-mode="props.editMode"
              :completed="Boolean(props.overrideCompleted || item.shotCompleted)"
              :completion-busy="props.completionBusyIndex === pageStart(page) + offset"
              @open-image="handleOpenImage(pageStart(page) + offset)"
              @toggle-completion="handleToggleCompletion(pageStart(page) + offset)"
              @update-note="emit('update-note', item, $event)"
              @update-anchor="(rawIndex, note) => emit('update-anchor', item, rawIndex, note)"
              @commit-text="emit('commit-text', item)"
            />
          </template>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.project-script-module { display: flex; flex: 1 1 0; flex-direction: column; gap: 6px; min-width: 0; min-height: 0; }
.project-script-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.project-script-heading h2 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 600; letter-spacing: -.02em; }
.project-script-tools { display: flex; align-items: center; gap: 10px; min-width: 0; }
.project-script-page-indicator { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.project-script-viewport {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
  border-radius: var(--radius-card);
  touch-action: pan-y;
  cursor: grab;
  user-select: none;
}
.project-script-viewport.is-dragging { cursor: grabbing; }
.project-script-track {
  display: flex;
  gap: 12px;
  height: 100%;
  will-change: transform;
  transition: transform .3s cubic-bezier(.22, .61, .36, 1);
}
.project-script-track.is-dragging,
.project-script-track.is-instant { transition: none; }
.project-script-page {
  display: grid;
  flex: 0 0 100%;
  min-width: 0;
  min-height: 0;
  height: 100%;
  gap: 10px;
  user-select: auto;
}
.project-script-page :deep(.project-script-block:hover) { box-shadow: 0 2px 4px rgb(30 30 60 / 5%), 0 14px 34px rgb(80 82 130 / 10%); }
@media (max-width: 560px) {
  .project-script-heading { align-items: center; }
  .project-script-tools { gap: 6px; }
  .project-script-page { gap: 8px; }
}
</style>
