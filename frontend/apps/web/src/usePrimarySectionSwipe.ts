import { onBeforeUnmount, onMounted, reactive, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { navigationDrawer } from './navigationDrawer'
import {
  primarySectionForNavigationPath,
  primarySectionForRouteName,
  primarySwipeDestination,
  primarySwipeTarget,
  type PrimarySection,
} from './primaryNavigation'
import { queueRouteSwipe } from './motion/navigationMotion'
import { SWIPE_HELD_STILL_MS } from './swipeSensitivity'

/** 手势开始前就应让出的控件、弹层、横向滚动区与独立画布；避免抢走它们的原交互。 */
const IGNORE_SELECTOR = [
  // 只有真正需要横向拖动的原生/自定义控件始终让出；普通按钮、标签和未聚焦输入框允许轻划切换栏目。
  'textarea', 'input[type="range"]', '[contenteditable="true"]', '[role="slider"]',
  '[role="checkbox"]', '[role="switch"]', '[role="tab"]', '[role="dialog"]',
  '.el-overlay', '.el-popper', '.el-dialog', '.el-message-box',
  '.app-navigation', '.navigation-backdrop', '.mobile-navigation-bar',
  '.calendar-search', '.calendar-jump-layer', '.gallery-sort-menu', '.gallery-sort-backdrop',
  '.image-anchor', '.resource-drag-handle', '.resource-resize-handle',
  '[data-route-swipe-ignore]',
].join(',')

/** 横向方向锁定的最小位移；比旧值更早锁定，短促滑动也会立即跟手。 */
const DIRECTION_LOCK_DISTANCE = 8
const DIRECTION_RATIO = 1.15
/** 纵向取消距离适当放宽：先给横向轻划留出识别时间，纵向滚动依旧不会被 preventDefault 阻塞。 */
const VERTICAL_CANCEL_DISTANCE = 14
const RESTORE_DURATION_MS = 190
const PREVIEW_X_VAR = '--primary-swipe-preview-x'
const PREVIEW_SLIDE_MS = 320
const PREVIEW_SLIDE_EASE = 'cubic-bezier(.16, 1, .3, 1)'
/** 新旧页滑过整屏后即可接受下一次滑动，不额外锁住手指。 */
const NAVIGATION_RELEASE_MS = PREVIEW_SLIDE_MS + 20

/** 滑动预览状态只负责挂载目标真实页面与方向，不随每个 move 触发 Vue 重渲染。 */
export interface PrimarySwipePreviewState {
  active: boolean
  /** 下一栏目为 1（目标在右侧），上一栏目为 -1（目标在左侧）。 */
  direction: -1 | 0 | 1
  section: PrimarySection | null
  path: string | null
}

export const primarySwipePreview = reactive<PrimarySwipePreviewState>({
  active: false,
  direction: 0,
  section: null,
  path: null,
})

interface SwipeGesture {
  x: number
  y: number
  time: number
  lastX: number
  lastTime: number
  velocity: number
  path: string
  locked: boolean
  frame: HTMLElement | null
  direction: -1 | 0 | 1
  target: string | undefined
  offset: number
}

/** 整屏过渡期间的新手势：只记录起止与速度，不挂载预览，待当前过渡收尾后继续切换。 */
interface PendingSwipe {
  x: number
  y: number
  time: number
  lastX: number
  lastTime: number
  velocity: number
  locked: boolean
}

/**
 * 一级栏目整屏左右滑动：方向锁定后当前页面 1:1 跟手，松手按距离或快速轻扫速度吸附到相邻栏目。
 *
 * 只在一级栏目页且底栏可见时接管单指横向手势；纵向滚动、正在编辑的输入控件、弹层、日历、
 * 横向滚动区、已缩放画布与抽屉边缘手势优先，普通按钮、标签和未聚焦输入框不再阻断轻划。
 * 过渡期间完成的第二次滑动会排队到整屏动画收尾后继续执行，避免连续切换栏目时被锁掉。
 */
export function usePrimarySectionSwipe(enabled: Ref<boolean>) {
  const router = useRouter()
  const route = useRoute()
  let gesture: SwipeGesture | null = null
  let navigating = false
  let pendingSwipe: PendingSwipe | null = null
  let queuedSwipe: { direction: -1 | 1; at: number } | null = null
  let restoring = false
  let suppressClick = false
  let suppressTimer: number | undefined
  let restoreTimer: number | undefined
  let previewTimer: number | undefined
  let navigationTimer: number | undefined
  let activeFrame: HTMLElement | null = null

  /** 清理当前手势记录；是否把页面弹回原位由调用方明确决定。 */
  function clearGesture(): void {
    gesture = null
  }

  /** 取当前路由页面框；只在静止状态下查询，过渡期间不开始新手势。 */
  function currentFrame(): HTMLElement | null {
    const frames = document.querySelectorAll<HTMLElement>('.route-page-frame')
    return frames[frames.length - 1] ?? null
  }

  /** 触摸起点是否位于应保留原交互的控件、弹层、横向滚动容器或缩放画布内。 */
  function shouldIgnore(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false
    if (target.closest(IGNORE_SELECTOR)) return true
    // 正在编辑的输入框保留光标与文本选择；未聚焦的输入框不阻断整页轻划切换。
    const active = document.activeElement
    if (active instanceof HTMLElement && target instanceof Node && (active === target || active.contains(target))
      && active.matches('input, textarea, select, [contenteditable="true"]')) return true
    if (document.querySelector('.el-overlay:not([style*="display: none"])')) return true
    const surface = target.closest<HTMLElement>('.content-zoom-surface')
    if (surface && Number(surface.style.zoom || 1) > 1) return true
    for (let node: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (node.scrollWidth > node.clientWidth + 2 && ['auto', 'scroll'].includes(style.overflowX)) return true
    }
    return false
  }

  /** 横滑被确认后只吞掉紧随其后的一个 click，防止页面切换同时打开卡片链接。 */
  function armClickSuppression(): void {
    suppressClick = true
    if (suppressTimer !== undefined) window.clearTimeout(suppressTimer)
    suppressTimer = window.setTimeout(() => {
      suppressClick = false
      suppressTimer = undefined
    }, 450)
  }

  function hidePreview(): void {
    primarySwipePreview.active = false
    primarySwipePreview.direction = 0
    primarySwipePreview.section = null
    primarySwipePreview.path = null
    document.documentElement.style.removeProperty(PREVIEW_X_VAR)
  }

  function schedulePreviewHide(delay: number): void {
    if (previewTimer !== undefined) window.clearTimeout(previewTimer)
    previewTimer = window.setTimeout(() => {
      previewTimer = undefined
      hidePreview()
    }, delay)
  }

  function showPreview(direction: -1 | 1, target: string): void {
    if (previewTimer !== undefined) {
      window.clearTimeout(previewTimer)
      previewTimer = undefined
    }
    primarySwipePreview.active = true
    primarySwipePreview.direction = direction
    primarySwipePreview.section = primarySectionForNavigationPath(target) ?? null
    primarySwipePreview.path = target
  }

  /** 当前真实预览层；它由 App 在锁定方向后挂载，内部直接渲染目标栏目页面。 */
  function previewElement(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.primary-swipe-preview')
  }

  function setPreviewX(x: number): void {
    document.documentElement.style.setProperty(PREVIEW_X_VAR, `${x}px`)
  }

  /** 取消手势后把页面平滑弹回原位；期间保留一层薄预览，回位完成后再关闭。 */
  function restoreFrame(current: SwipeGesture): void {
    clearGesture()
    const frame = current.frame
    if (!frame) {
      hidePreview()
      return
    }
    restoring = true
    if (restoreTimer !== undefined) window.clearTimeout(restoreTimer)
    frame.style.transition = `transform ${RESTORE_DURATION_MS}ms cubic-bezier(.22,.61,.36,1)`
    frame.style.transform = 'translate3d(0px, 0, 0)'
    const preview = previewElement()
    if (preview && primarySwipePreview.active) {
      const currentTransform = getComputedStyle(preview).transform
      const targetX = current.direction * window.innerWidth
      if (currentTransform && currentTransform !== 'none') preview.style.transform = currentTransform
      preview.getBoundingClientRect()
      preview.style.transition = `transform ${RESTORE_DURATION_MS}ms cubic-bezier(.22,.61,.36,1)`
      preview.style.transform = `translate3d(${targetX}px, 0, 0)`
      setPreviewX(targetX)
    }
    restoreTimer = window.setTimeout(() => {
      restoreTimer = undefined
      frame.style.transition = ''
      frame.style.transform = ''
      frame.classList.remove('is-primary-swiping')
      activeFrame = null
      restoring = false
      hidePreview()
    }, RESTORE_DURATION_MS + 20)
  }

  /** 未锁定或放弃手势时只清状态；已拖动的页面按需弹回。 */
  function abortGesture(restore = true): void {
    pendingSwipe = null
    const current = gesture
    clearGesture()
    if (current?.frame && restore) {
      restoreFrame(current)
      return
    }
    if (current?.frame) {
      current.frame.style.transition = ''
      current.frame.style.transform = ''
      current.frame.classList.remove('is-primary-swiping')
      activeFrame = null
    }
    hidePreview()
  }

  /** 回位动画中允许新手势立即接管：结束回弹并归位旧页，避免一次短划未达阈值后紧接着的第二次滑动被忽略。 */
  function cancelRestore(): void {
    if (!restoring) return
    restoring = false
    if (restoreTimer !== undefined) { window.clearTimeout(restoreTimer); restoreTimer = undefined }
    if (activeFrame) {
      activeFrame.style.transition = ''
      activeFrame.style.transform = ''
      activeFrame.classList.remove('is-primary-swiping')
      activeFrame = null
    }
    hidePreview()
  }

  /** 仅在整屏滑过动画结束后解除导航锁，让连续切换栏目无需等待额外冷却时间。 */
  function releaseNavigationAfterTransition(): void {
    if (navigationTimer !== undefined) window.clearTimeout(navigationTimer)
    navigationTimer = window.setTimeout(() => {
      navigationTimer = undefined
      navigating = false
      const queued = queuedSwipe
      queuedSwipe = null
      // 过渡期间完成的第二次滑动在收尾后继续执行；超过短窗口的迟到手势不再突然换页。
      if (queued && Date.now() - queued.at <= 900) executeQueuedSwipe(queued.direction)
    }, NAVIGATION_RELEASE_MS)
  }

  /** 执行过渡期间排队的同方向切换：从当前栏目继续切到相邻栏目，首尾仍不循环。 */
  function executeQueuedSwipe(direction: -1 | 1): void {
    const section = primarySectionForRouteName(route.name)
    const target = section ? primarySwipeTarget(section, direction) : undefined
    if (!target || target === route.path) return
    navigating = true
    armClickSuppression()
    queueRouteSwipe(direction, 0)
    void router.push(target).finally(releaseNavigationAfterTransition)
  }

  function onTouchStart(event: TouchEvent): void {
    if (!enabled.value || navigationDrawer.progress > 0 || navigationDrawer.dragging) return
    // 回弹期间新手指可直接接管，不再把这段 190ms 动画当作必须等待的锁定窗口。
    if (restoring) cancelRestore()
    if (navigating) {
      // 连续切换时上一段整屏过渡可能还没收尾：先记录新手势，结束后继续切到下一步。
      pendingSwipe = null
      if (event.touches.length !== 1 || shouldIgnore(event.target) || document.body.classList.contains('route-motion-active')) return
      const touch = event.touches[0]!
      const stamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
      pendingSwipe = { x: touch.clientX, y: touch.clientY, time: stamp, lastX: touch.clientX, lastTime: stamp, velocity: 0, locked: false }
      return
    }
    pendingSwipe = null
    if (gesture) {
      abortGesture(true)
      return
    }
    if (event.touches.length !== 1 || shouldIgnore(event.target)) return
    if (document.body.classList.contains('route-motion-active')) return
    const touch = event.touches[0]!
    const stamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
    gesture = {
      x: touch.clientX,
      y: touch.clientY,
      time: stamp,
      lastX: touch.clientX,
      lastTime: stamp,
      velocity: 0,
      path: route.fullPath,
      locked: false,
      frame: null,
      direction: 0,
      target: undefined,
      offset: 0,
    }
  }

  function onTouchMove(event: TouchEvent): void {
    if (pendingSwipe) {
      if (event.touches.length !== 1) { pendingSwipe = null; return }
      const touch = event.touches[0]!
      const stamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
      const dx = touch.clientX - pendingSwipe.x
      const dy = touch.clientY - pendingSwipe.y
      pendingSwipe.velocity = (touch.clientX - pendingSwipe.lastX) / Math.max(1, stamp - pendingSwipe.lastTime)
      pendingSwipe.lastX = touch.clientX
      pendingSwipe.lastTime = stamp
      if (!pendingSwipe.locked) {
        if (Math.abs(dy) > VERTICAL_CANCEL_DISTANCE && Math.abs(dy) > Math.abs(dx) * DIRECTION_RATIO) { pendingSwipe = null; return }
        if (Math.abs(dx) < DIRECTION_LOCK_DISTANCE || Math.abs(dx) < Math.abs(dy) * DIRECTION_RATIO) return
        pendingSwipe.locked = true
      }
      // 过渡期间确认横向后也阻止浏览器接管；纵向手势仍直接交还页面。
      if (event.cancelable) event.preventDefault()
      return
    }
    const current = gesture
    if (!current) return
    if (event.touches.length !== 1 || navigationDrawer.progress > 0 || navigationDrawer.dragging) {
      abortGesture(true)
      return
    }
    const touch = event.touches[0]!
    const dx = touch.clientX - current.x
    const dy = touch.clientY - current.y
    // 记录末段移动速度：按下停顿或慢拖后轻甩仍能按最后一次移动识别，不被平均速度拖累。
    const moveStamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
    current.velocity = (touch.clientX - current.lastX) / Math.max(1, moveStamp - current.lastTime)
    current.lastX = touch.clientX
    current.lastTime = moveStamp
    if (!current.locked) {
      // 纵向优先交给页面滚动；横向锁定前不 preventDefault，避免页面滚动被拖慢。
      if (Math.abs(dy) > VERTICAL_CANCEL_DISTANCE && Math.abs(dy) > Math.abs(dx) * DIRECTION_RATIO) {
        abortGesture(false)
        return
      }
      if (Math.abs(dx) < DIRECTION_LOCK_DISTANCE || Math.abs(dx) < Math.abs(dy) * DIRECTION_RATIO) return
      const section = primarySectionForRouteName(route.name)
      const direction: -1 | 1 = dx < 0 ? 1 : -1
      const target = section ? primarySwipeTarget(section, direction) : undefined
      // 首尾边界不抢占手势，让浏览器处理边缘回弹或系统返回。
      if (!target) {
        abortGesture(false)
        return
      }
      const frame = currentFrame()
      if (!frame) {
        abortGesture(false)
        return
      }
      current.locked = true
      current.direction = direction
      current.target = target
      current.frame = frame
      activeFrame = frame
      frame.classList.add('is-primary-swiping')
      frame.style.transition = 'none'
      showPreview(direction, target)
    }
    if (event.cancelable) event.preventDefault()
    const width = Math.max(1, window.innerWidth)
    const offset = Math.max(-width, Math.min(width, dx))
    current.offset = offset
    if (current.frame) current.frame.style.transform = `translate3d(${offset}px, 0, 0)`
    if (current.direction) setPreviewX(offset + current.direction * width)
  }

  function onTouchEnd(event: TouchEvent): void {
    if (pendingSwipe) {
      const pending = pendingSwipe
      pendingSwipe = null
      if (event.changedTouches.length !== 1) return
      const touch = event.changedTouches[0]!
      const endStamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
      const heldStill = endStamp - pending.lastTime > SWIPE_HELD_STILL_MS
      const target = primarySwipeDestination(route.name, pending, { x: touch.clientX, y: touch.clientY }, window.innerWidth, Math.max(1, endStamp - pending.time), heldStill ? 0 : pending.velocity)
      if (!target) return
      const direction: -1 | 1 = touch.clientX < pending.x ? 1 : -1
      armClickSuppression()
      if (event.cancelable) event.preventDefault()
      if (navigating) queuedSwipe = { direction, at: Date.now() }
      else executeQueuedSwipe(direction)
      return
    }
    const current = gesture
    clearGesture()
    if (!current || route.fullPath !== current.path || navigating || event.changedTouches.length !== 1) {
      if (current) restoreFrame(current)
      return
    }
    const touch = event.changedTouches[0]!
    const dx = touch.clientX - current.x
    // 已锁定方向后反向拖回原点附近：不切换，直接弹回。
    if (current.locked && ((current.direction === 1 && dx >= 0) || (current.direction === -1 && dx <= 0))) {
      restoreFrame(current)
      return
    }
    // 用触摸事件自身的时间戳计算速度，排除真实预览挂载造成的处理延迟，同时正确识别松手前的停住。
    const endStamp = event.timeStamp > 0 ? event.timeStamp : performance.now()
    const duration = Math.max(1, endStamp - current.time)
    const heldStill = endStamp - current.lastTime > SWIPE_HELD_STILL_MS
    const target = primarySwipeDestination(route.name, current, { x: touch.clientX, y: touch.clientY }, window.innerWidth, duration, heldStill ? 0 : current.velocity)
    if (!target) {
      restoreFrame(current)
      return
    }
    const direction: -1 | 1 = touch.clientX < current.x ? 1 : -1
    if (current.locked && direction !== current.direction) {
      restoreFrame(current)
      return
    }
    if (event.cancelable) event.preventDefault()
    armClickSuppression()
    navigating = true
    const width = Math.max(1, window.innerWidth)
    const offset = Math.max(-width, Math.min(width, touch.clientX - current.x))
    current.offset = offset
    if (current.frame) current.frame.style.transform = `translate3d(${offset}px, 0, 0)`
    const preview = current.frame ? previewElement() : null
    const livePreview = Boolean(current.frame && preview && primarySwipePreview.active)
    if (livePreview && preview) {
      // 预览页是真实目标页面：旧页面与预览用同一时长、同一缓动、同一帧起点同步滑过整屏。
      const frame = current.frame!
      const oldTransform = getComputedStyle(frame).transform
      if (oldTransform && oldTransform !== 'none') frame.style.transform = oldTransform
      frame.getBoundingClientRect()
      frame.style.transition = `transform ${PREVIEW_SLIDE_MS}ms ${PREVIEW_SLIDE_EASE}`
      frame.style.transform = `translate3d(${-direction * width}px, 0, 0)`
      const currentTransform = getComputedStyle(preview).transform
      if (currentTransform && currentTransform !== 'none') preview.style.transform = currentTransform
      preview.getBoundingClientRect()
      preview.style.zIndex = '2'
      preview.style.transition = `transform ${PREVIEW_SLIDE_MS}ms ${PREVIEW_SLIDE_EASE}`
      preview.style.transform = 'translate3d(0px, 0, 0)'
      setPreviewX(0)
      // 新页面已经在预览之下从 0 就位；路由只等待衔接结束并清理旧页面，不再覆盖真实预览。
      queueRouteSwipe(direction, 0, true)
    } else {
      if (primarySwipePreview.active) hidePreview()
      queueRouteSwipe(direction, current.frame ? offset : 0)
    }
    // 锚点页面加载较慢时仍保留真实预览；路由确认后再留一小段时间隐藏，等新页面挂载完成。
    schedulePreviewHide(livePreview ? 1500 : 1200)
    void router.push(target).finally(releaseNavigationAfterTransition)
  }

  function onClickCapture(event: MouseEvent): void {
    if (!suppressClick) return
    suppressClick = false
    if (suppressTimer !== undefined) {
      window.clearTimeout(suppressTimer)
      suppressTimer = undefined
    }
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  watch(() => route.fullPath, () => {
    const current = gesture
    clearGesture()
    activeFrame = null
    // 有真实目标页面预览时，等新旧页面整屏衔接结束再隐藏；无预览的快速轻扫仍由路由动效接管。
    if (navigating) {
      if (primarySwipePreview.active) schedulePreviewHide(NAVIGATION_RELEASE_MS)
      else hidePreview()
      return
    }
    if (current?.frame) restoreFrame(current)
    else hidePreview()
  })
  watch(enabled, value => {
    if (!value) { pendingSwipe = null; queuedSwipe = null; abortGesture(true) }
  })
  watch(() => [navigationDrawer.progress, navigationDrawer.dragging], () => {
    if (navigationDrawer.dragging || navigationDrawer.progress > 0) { pendingSwipe = null; queuedSwipe = null; abortGesture(true) }
  })

  const onResize = () => { pendingSwipe = null; queuedSwipe = null; abortGesture(true) }
  const onTouchCancel = () => { pendingSwipe = null; queuedSwipe = null; abortGesture(true) }

  onMounted(() => {
    window.addEventListener('resize', onResize)
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    document.addEventListener('touchcancel', onTouchCancel, true)
    document.addEventListener('click', onClickCapture, true)
  })

  onBeforeUnmount(() => {
    pendingSwipe = null
    queuedSwipe = null
    abortGesture(true)
    window.removeEventListener('resize', onResize)
    document.removeEventListener('touchstart', onTouchStart, true)
    document.removeEventListener('touchmove', onTouchMove, true)
    document.removeEventListener('touchend', onTouchEnd, true)
    document.removeEventListener('touchcancel', onTouchCancel, true)
    document.removeEventListener('click', onClickCapture, true)
    if (suppressTimer !== undefined) window.clearTimeout(suppressTimer)
    if (restoreTimer !== undefined) window.clearTimeout(restoreTimer)
    if (previewTimer !== undefined) window.clearTimeout(previewTimer)
    if (navigationTimer !== undefined) window.clearTimeout(navigationTimer)
    document.documentElement.style.removeProperty(PREVIEW_X_VAR)
    if (activeFrame) {
      activeFrame.style.transition = ''
      activeFrame.style.transform = ''
      activeFrame.classList.remove('is-primary-swiping')
      activeFrame = null
    }
    hidePreview()
  })
}
