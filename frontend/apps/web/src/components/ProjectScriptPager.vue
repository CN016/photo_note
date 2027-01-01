<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ProjectScriptBlock from './ProjectScriptBlock.vue'
import type { ProjectScriptImage } from '../scripts/projectScriptData'
import { loadThumbnail } from '../images/thumbnails'
import { SWIPE_AXIS_RATIO, SWIPE_HELD_STILL_MS } from '../swipeSensitivity'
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
  reorderBusy?: boolean
}>()
const emit = defineEmits<{
  'open-image': [index: number]
  'toggle-completion': [index: number]
  'update-note': [item: ProjectScriptImage, html: string]
  'update-anchor': [item: ProjectScriptImage, rawIndex: number, note: string]
  'commit-text': [item: ProjectScriptImage]
  'reorder': [from: number, to: number]
  'page-change': [current: number, total: number]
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
const reorderActive = ref(false)
const reorderSourceIndex = ref<number | null>(null)
const reorderTargetIndex = ref<number | null>(null)
const pointers = new Map<number, { x: number; y: number }>()
const ignoredPointers = new Set<number>()
interface ReorderCandidate { pointerId: number; index: number; startX: number; startY: number; armed: boolean; timer?: number }
const REORDER_LONG_PRESS_MS = 260
const REORDER_DRAG_START_PX = 4
const REORDER_EDGE_FLIP_DELAY_MS = 460
let swipe: { id: number; startX: number; startY: number; lastX: number; lastY: number; lastTime: number; velocity: number; rawDeltaX: number; active: boolean; cancelled: boolean } | null = null
let pinchBaseDistance = 0
let pinching = false
let reorderCandidate: ReorderCandidate | null = null
let reorderPointerId: number | null = null
let reorderEdgeTimer: number | undefined
let reorderEdgeDirection = 0
let reorderStartPage = 0
let reorderLastX = 0
let reorderLastY = 0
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

/** 只有编辑态的图片关闭区域支持长按换位；文本区、完成勾选与翻页空白仍维持原手势。 */
function isReorderImageTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('.project-script-image-button'))
}

/** 从卡片根节点读取全局图片序号；没有挂载或非法值不参与换位。 */
function scriptIndexAt(target: EventTarget | null): number | null {
  if (!(target instanceof Element)) return null
  const block = target.closest<HTMLElement>('[data-script-index]')
  const value = Number(block?.dataset.scriptIndex)
  return Number.isInteger(value) && value >= 0 ? value : null
}

function isCurrentPageItem(index: number): boolean {
  const start = pageStart(currentPage.value)
  return index >= start && index < start + layout.value.perPage && index < props.items.length
}

function cancelReorderCandidate(): void {
  if (reorderCandidate?.timer !== undefined) window.clearTimeout(reorderCandidate.timer)
  reorderCandidate = null
}

function cancelReorderEdgeFlip(): void {
  if (reorderEdgeTimer !== undefined) window.clearTimeout(reorderEdgeTimer)
  reorderEdgeTimer = undefined
  reorderEdgeDirection = 0
}

function clearReorderVisuals(): void {
  cancelReorderEdgeFlip()
  reorderActive.value = false
  reorderSourceIndex.value = null
  reorderTargetIndex.value = null
}

/** 初始化候选长按：鼠标立即可拖，触控保持 260ms 静止后才进入拖动，避免与翻页和纵向滚动冲突。 */
function startReorderCandidate(event: PointerEvent, index: number): void {
  cancelReorderCandidate()
  const candidate: ReorderCandidate = {
    pointerId: event.pointerId,
    index,
    startX: event.clientX,
    startY: event.clientY,
    armed: event.pointerType === 'mouse',
  }
  reorderCandidate = candidate
  if (!candidate.armed) {
    candidate.timer = window.setTimeout(() => {
      if (reorderCandidate !== candidate) return
      candidate.armed = true
      candidate.timer = undefined
      suppressClicksBriefly()
    }, REORDER_LONG_PRESS_MS)
  }
}

function beginReorder(candidate: ReorderCandidate): void {
  cancelReorderCandidate()
  reorderStartPage = currentPage.value
  reorderPointerId = candidate.pointerId
  reorderActive.value = true
  reorderSourceIndex.value = candidate.index
  reorderTargetIndex.value = candidate.index
  if (swipe?.active) suppressClicksBriefly()
  swipe = null
  dragging.value = false
  dragOffset.value = 0
  pinching = false
  animatePage.value = true
  suppressClicksBriefly()
}

function scheduleReorderPageFlip(x: number): void {
  const edge = Math.min(64, Math.max(30, viewportWidth.value * 0.09))
  const direction = x <= edge && currentPage.value > 0 ? -1
    : x >= viewportWidth.value - edge && currentPage.value < pageCount.value - 1 ? 1 : 0
  if (direction === 0) {
    cancelReorderEdgeFlip()
    return
  }
  if (direction === reorderEdgeDirection) return
  cancelReorderEdgeFlip()
  reorderEdgeDirection = direction
  reorderEdgeTimer = window.setTimeout(() => {
    reorderEdgeTimer = undefined
    if (!reorderActive.value) return
    const next = currentPage.value + reorderEdgeDirection
    reorderEdgeDirection = 0
    if (next < 0 || next >= pageCount.value) return
    animatePage.value = false
    currentPage.value = next
    dragOffset.value = 0
    reorderTargetIndex.value = null
    void nextTick(() => {
      animatePage.value = true
      preloadAroundPage()
      const target = scriptIndexAt(document.elementFromPoint(reorderLastX, reorderLastY))
      reorderTargetIndex.value = target !== null && isCurrentPageItem(target) ? target : null
    })
  }, REORDER_EDGE_FLIP_DELAY_MS)
}

/** 根据当前指针命中更新目标卡片；靠近左右边缘时短暂停留可自动翻页继续拖。 */
function updateReorderTarget(event: PointerEvent): void {
  reorderLastX = event.clientX
  reorderLastY = event.clientY
  const hit = document.elementFromPoint(event.clientX, event.clientY)
  const target = scriptIndexAt(hit)
  reorderTargetIndex.value = target !== null && isCurrentPageItem(target) ? target : null
  scheduleReorderPageFlip(event.clientX)
}

/**
 * 处理换位候选的移动。返回 true 时本次移动已由换位手势消费，调用方不能再执行翻页。
 * 未达到长按时间就明显移动会取消候选，让单指横滑仍按原逻辑翻页。
 */
function handleReorderMove(event: PointerEvent): boolean {
  if (reorderActive.value) {
    if (reorderPointerId !== event.pointerId) return false
    updateReorderTarget(event)
    return true
  }
  const candidate = reorderCandidate
  if (!candidate || candidate.pointerId !== event.pointerId) return false
  const distance = Math.hypot(event.clientX - candidate.startX, event.clientY - candidate.startY)
  if (candidate.armed) {
    if (distance < REORDER_DRAG_START_PX) return true
    beginReorder(candidate)
    updateReorderTarget(event)
    return true
  }
  if (distance >= SWIPE_PAGE_MIN_START_PX) cancelReorderCandidate()
  return distance < SWIPE_PAGE_MIN_START_PX
}

/** 松手时提交起止位置；取消手势不提交。返回 true 表示换位手势已结束，不再走普通翻页收尾。 */
function finishReorderPointer(event: PointerEvent, cancelled: boolean): boolean {
  const candidate = reorderCandidate
  cancelReorderCandidate()
  if (!reorderActive.value) return false
  if (reorderPointerId !== event.pointerId) return false
  const from = reorderSourceIndex.value
  const to = reorderTargetIndex.value
  const startPage = reorderStartPage
  reorderPointerId = null
  clearReorderVisuals()
  pointers.delete(event.pointerId)
  if (pointers.size === 0) {
    pinching = false
    swipe = null
    dragging.value = false
    dragOffset.value = 0
  }
  if (cancelled && currentPage.value !== startPage) {
    animatePage.value = false
    currentPage.value = startPage
    void nextTick(() => { animatePage.value = true; preloadAroundPage() })
  }
  suppressClicksBriefly()
  if (!cancelled && from !== null && to !== null && from !== to) emit('reorder', from, to)
  return true
}

function onPointerDown(event: PointerEvent): void {
  if ((event.pointerType === 'mouse' && event.button !== 0) || reorderActive.value) return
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
  if (!ignoring && pointers.size === 0 && props.editMode && !props.reorderBusy && !reorderCandidate && isReorderImageTarget(event.target)) {
    const index = scriptIndexAt(event.target)
    if (index !== null && isCurrentPageItem(index)) startReorderCandidate(event, index)
  }
  if (ignoring && pointers.size > 0) ignoredPointers.delete(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size >= 2) {
    cancelReorderCandidate()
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
  if (handleReorderMove(event)) {
    if (event.cancelable) event.preventDefault()
    return
  }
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
    // 与图片详情共用方向比例：短划可尽早锁定，同时斜向手势仍优先归还页面滚动。
    if (Math.abs(rawDx) >= SWIPE_PAGE_MIN_START_PX && Math.abs(rawDx) > Math.abs(rawDy) * SWIPE_AXIS_RATIO) {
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
    const heldStill = performance.now() - activeSwipe.lastTime > SWIPE_HELD_STILL_MS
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
  if (!event.ctrlKey || reorderActive.value) return
  event.preventDefault()
  const next = nextProjectScriptLayoutForPinch(
    layoutIndex.value,
    event.deltaY < 0 ? PINCH_LAYOUT_ZOOM_IN_RATIO : PINCH_LAYOUT_ZOOM_OUT_RATIO,
  )
  if (next !== layoutIndex.value) selectLayout(next)
}

function pointerOnWindow(event: Event): void {
  if (!(event instanceof PointerEvent)) return
  ignoredPointers.delete(event.pointerId)
  if (finishReorderPointer(event, event.type === 'pointercancel')) return
  if (event.type === 'pointercancel') onWindowPointerCancel(event)
  else onWindowPointerUp(event)
}

defineExpose({ goToItem })

watch(() => props.items.length, () => {
  const clamped = clampProjectScriptPage(currentPage.value, props.items.length, layoutIndex.value)
  if (clamped !== currentPage.value) currentPage.value = clamped
  preloadAroundPage()
})

watch([currentPage, layoutIndex], () => { preloadAroundPage() }, { flush: 'post' })
/** 页码与矩阵页数由分页模块统一维护，父页面第一行的页码通过该事件即时同步。 */
watch([currentPage, pageCount], () => { emit('page-change', currentPage.value + 1, pageCount.value) })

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
  emit('page-change', currentPage.value + 1, pageCount.value)
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  window.removeEventListener('pointerup', pointerOnWindow, true)
  window.removeEventListener('pointercancel', pointerOnWindow, true)
  pointers.clear()
  ignoredPointers.clear()
  cancelReorderCandidate()
  clearReorderVisuals()
  swipe = null
})
</script>

<template>
  <section class="project-script-module" :aria-label="t('projectPreview.script')">
    <div
      ref="viewport"
      class="project-script-viewport"
      :class="{ 'is-dragging': dragging, 'is-reordering': reorderActive }"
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
              :data-script-index="pageStart(page) + offset"
              :class="{
                'is-reorder-source': reorderSourceIndex === pageStart(page) + offset,
                'is-reorder-target': reorderActive && reorderTargetIndex === pageStart(page) + offset && reorderTargetIndex !== reorderSourceIndex,
              }"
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
.project-script-viewport.is-reordering { cursor: grabbing; }
.project-script-viewport.is-reordering .project-script-page { user-select: none; }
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
.project-script-page :deep(.project-script-block) { transition: opacity .16s ease, transform .16s ease, box-shadow .16s ease; }
.project-script-page :deep(.project-script-block.is-reorder-source) { opacity: .28; transform: scale(.96); }
.project-script-page :deep(.project-script-block.is-reorder-target) { outline: 2px solid var(--accent); outline-offset: -2px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent); }
.project-script-viewport.is-reordering :deep(.project-script-image-button) { cursor: grabbing; }
@media (max-width: 560px) {
  .project-script-page { gap: 8px; }
}
</style>
