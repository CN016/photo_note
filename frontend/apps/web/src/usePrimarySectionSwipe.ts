import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { navigationDrawer } from './navigationDrawer'
import { primarySectionForRouteName, primarySwipeDestination, primarySwipeTarget } from './primaryNavigation'
import { queueRouteSwipe } from './motion/navigationMotion'

/** 手势开始前就应让出的控件、弹层、横向滚动区与独立画布；避免抢走它们的原交互。 */
const IGNORE_SELECTOR = [
  'input', 'textarea', 'select', 'button', 'label',
  '[contenteditable="true"]', '[role="button"]', '[role="slider"]', '[role="combobox"]',
  '[role="checkbox"]', '[role="switch"]', '[role="tab"]', '[role="dialog"]',
  '.el-overlay', '.el-popper', '.el-dialog', '.el-message-box',
  '.app-navigation', '.navigation-backdrop', '.mobile-navigation-bar',
  '.calendar-search', '.calendar-jump-layer', '.gallery-sort-menu', '.gallery-sort-backdrop',
  '.image-anchor', '.resource-drag-handle', '.resource-resize-handle',
  '[data-route-swipe-ignore]',
].join(',')

interface SwipeStart {
  x: number
  y: number
  path: string
  locked: boolean
}

/**
 * 一级栏目之间整屏左右滑动切换。
 *
 * 仅在一级栏目页且底栏可见时接管单指横向手势；先让抽屉的贴边右滑、日期/图表横向容器、
 * 输入控件、弹层与已缩放的安卓主体处理。方向锁定前不阻止默认行为，纵向滚动保持原样；
 * 锁定后阻止浏览器接管横滑，并在松手达到阈值时清一次点击抑制，避免误触卡片或链接。
 */
export function usePrimarySectionSwipe(enabled: Ref<boolean>) {
  const router = useRouter()
  const route = useRoute()
  let start: SwipeStart | null = null
  let navigating = false
  let suppressClick = false
  let suppressTimer: number | undefined

  /** 清理当前手势；路由变化、多指、取消或页面隐藏时都不会留下半截状态。 */
  function cancel(): void {
    start = null
  }

  /** 触摸起点是否位于应保留原交互的控件、弹层、横向滚动容器或缩放画布内。 */
  function shouldIgnore(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false
    if (target.closest(IGNORE_SELECTOR)) return true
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

  function onTouchStart(event: TouchEvent): void {
    cancel()
    if (!enabled.value || navigating || navigationDrawer.progress > 0 || navigationDrawer.dragging) return
    if (event.touches.length !== 1 || shouldIgnore(event.target)) return
    if (document.body.classList.contains('route-motion-active')) return
    const touch = event.touches[0]!
    start = { x: touch.clientX, y: touch.clientY, path: route.fullPath, locked: false }
  }

  function onTouchMove(event: TouchEvent): void {
    if (!start) return
    if (event.touches.length !== 1 || navigationDrawer.progress > 0 || navigationDrawer.dragging) {
      cancel()
      return
    }
    const touch = event.touches[0]!
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (!start.locked) {
      // 纵向优先交给页面滚动；横向锁定前不 preventDefault。
      if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
        cancel()
        return
      }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return
      const section = primarySectionForRouteName(route.name)
      const target = section ? primarySwipeTarget(section, dx < 0 ? 1 : -1) : undefined
      // 首尾边界不抢占手势，让浏览器处理边缘回弹或系统返回。
      if (!target) {
        cancel()
        return
      }
      start.locked = true
    }
    if (event.cancelable) event.preventDefault()
  }

  function onTouchEnd(event: TouchEvent): void {
    const gesture = start
    cancel()
    if (!gesture || route.fullPath !== gesture.path || navigating || event.changedTouches.length !== 1) return
    const touch = event.changedTouches[0]!
    const target = primarySwipeDestination(route.name, gesture, { x: touch.clientX, y: touch.clientY }, window.innerWidth)
    if (!target) return
    if (event.cancelable) event.preventDefault()
    armClickSuppression()
    navigating = true
    queueRouteSwipe(touch.clientX < gesture.x ? 1 : -1)
    void router.push(target).finally(() => {
      window.setTimeout(() => { navigating = false }, 180)
    })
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

  watch(() => route.fullPath, cancel)
  watch(enabled, value => { if (!value) cancel() })
  watch(() => [navigationDrawer.progress, navigationDrawer.dragging], () => {
    if (navigationDrawer.dragging || navigationDrawer.progress > 0) cancel()
  })

  onMounted(() => {
    window.addEventListener('resize', cancel)
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    document.addEventListener('touchcancel', cancel, true)
    document.addEventListener('click', onClickCapture, true)
  })

  onBeforeUnmount(() => {
    cancel()
    window.removeEventListener('resize', cancel)
    document.removeEventListener('touchstart', onTouchStart, true)
    document.removeEventListener('touchmove', onTouchMove, true)
    document.removeEventListener('touchend', onTouchEnd, true)
    document.removeEventListener('touchcancel', cancel, true)
    document.removeEventListener('click', onClickCapture, true)
    if (suppressTimer !== undefined) window.clearTimeout(suppressTimer)
  })
}
