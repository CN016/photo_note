import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  PRIMARY_NAVIGATION,
  primarySectionForNavigationPath,
  primarySectionForRouteName,
  primarySwipeDestination,
  primarySwipeTarget,
} from './primaryNavigation'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('一级栏目左右滑动导航', () => {
  it('底栏顺序固定为灵感库、策划、交付、我的，左右滑只切换相邻栏目且首尾不循环', () => {
    expect(PRIMARY_NAVIGATION.map(item => item.path)).toEqual(['/inspirations', '/projects', '/delivery', '/profile'])
    expect(primarySectionForNavigationPath('/projects')).toBe('projects')
    expect(primarySectionForNavigationPath('/unknown')).toBeUndefined()
    expect(primarySwipeTarget('inspirations', 1)).toBe('/projects')
    expect(primarySwipeTarget('projects', 1)).toBe('/delivery')
    expect(primarySwipeTarget('delivery', 1)).toBe('/profile')
    expect(primarySwipeTarget('profile', 1)).toBeUndefined()
    expect(primarySwipeTarget('profile', -1)).toBe('/delivery')
    expect(primarySwipeTarget('delivery', -1)).toBe('/projects')
    expect(primarySwipeTarget('projects', -1)).toBe('/inspirations')
    expect(primarySwipeTarget('inspirations', -1)).toBeUndefined()
  })

  it('一级栏目内的列表与子页面沿用所属栏目，未登记页面不参与整屏切换', () => {
    expect(primarySectionForRouteName('gallery')).toBe('inspirations')
    expect(primarySectionForRouteName('inspiration-statistics')).toBe('inspirations')
    expect(primarySectionForRouteName('new-inspiration')).toBe('inspirations')
    expect(primarySectionForRouteName('project-reviews')).toBe('projects')
    expect(primarySectionForRouteName('portfolios')).toBe('delivery')
    expect(primarySectionForRouteName('portfolio-detail')).toBe('delivery')
    expect(primarySectionForRouteName('messages')).toBe('profile')
    expect(primarySectionForRouteName('ledger')).toBe('profile')
    expect(primarySectionForRouteName('planning-messages')).toBe('profile')
    expect(primarySectionForRouteName('schedule')).toBeUndefined()
    expect(primarySectionForRouteName('public-portfolio')).toBeUndefined()
    expect(primarySectionForRouteName(undefined)).toBeUndefined()
  })

  it('左滑去下一栏目、右滑回上一栏目，首尾和未登记页面没有目标', () => {
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBe('/projects')
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBe('/delivery')
    expect(primarySwipeDestination('delivery', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBe('/profile')
    expect(primarySwipeDestination('profile', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('profile', { x: 150, y: 300 }, { x: 280, y: 305 }, 430)).toBe('/delivery')
    expect(primarySwipeDestination('gallery', { x: 150, y: 300 }, { x: 280, y: 305 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('messages', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('messages', { x: 150, y: 300 }, { x: 280, y: 305 }, 430)).toBe('/delivery')
    expect(primarySwipeDestination('schedule', { x: 280, y: 300 }, { x: 150, y: 305 }, 430)).toBeUndefined()
  })

  it('距离阈值为屏宽 3%（最少 12px、宽屏最多 32px），纵向超过 44px 或斜向比例不足都不触发', () => {
    // 430px：阈值 430×0.03=12.9px。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 268, y: 300 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 267, y: 300 }, 430)).toBe('/projects')
    // 320px：阈值 min(32, max(12, 9.6))=12px，正好达到即可切换。
    expect(primarySwipeDestination('gallery', { x: 260, y: 300 }, { x: 248, y: 300 }, 320)).toBe('/projects')
    expect(primarySwipeDestination('gallery', { x: 260, y: 300 }, { x: 249, y: 300 }, 320)).toBeUndefined()
    // 很窄的布局仍有 12px 下限。
    expect(primarySwipeDestination('gallery', { x: 100, y: 300 }, { x: 88, y: 300 }, 180)).toBe('/projects')
    expect(primarySwipeDestination('gallery', { x: 100, y: 300 }, { x: 89, y: 300 }, 180)).toBeUndefined()
    // 宽屏最多要求 32px，避免为了换一页拖很长距离。
    expect(primarySwipeDestination('gallery', { x: 900, y: 300 }, { x: 868, y: 300 }, 1600)).toBe('/projects')
    expect(primarySwipeDestination('gallery', { x: 900, y: 300 }, { x: 869, y: 300 }, 1600)).toBeUndefined()
    // 纵向滚动或斜向拖拽不抢页面滚动。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 150, y: 345 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 230, y: 344 }, 430)).toBeUndefined()
  })

  it('轻轻短划即可切换，慢速短拖与未到速度的轻扫仍回弹', () => {
    // 10px / 40ms = 0.25px/ms，虽不到 12.9px 距离阈值仍触发。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 270, y: 301 }, 430, 40)).toBe('/projects')
    // 10px / 200ms = 0.05px/ms，速度不足且距离也没到阈值，不触发。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 270, y: 301 }, 430, 200)).toBeUndefined()
    // 6px / 40ms = 0.15px/ms 的轻扫达到最小位移即触发。
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 274, y: 300 }, 430, 40)).toBe('/delivery')
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 274, y: 300 }, 430, 100)).toBeUndefined()
    // 不到 6px 的快速抖动不触发，避免点击误触。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 275, y: 300 }, 430, 20)).toBeUndefined()
    // 慢速但位移达到 12.9px 仍然切换。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 266, y: 300 }, 430, 600)).toBe('/projects')
    // 真实手势传入末段速度时，即使总时长较长，按下停顿后快速轻甩也能识别。
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 272, y: 300 }, 430, 1000, -0.2)).toBe('/delivery')
    // 速度方向与位移相反、速度不足或停顿清零时不按轻扫处理，且 8px 未到距离阈值。
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 272, y: 300 }, 430, 1000, 0.2)).toBeUndefined()
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 272, y: 300 }, 430, 1000, -0.05)).toBeUndefined()
    expect(primarySwipeDestination('projects', { x: 280, y: 300 }, { x: 272, y: 300 }, 430, 1000, 0)).toBeUndefined()
  })
})

describe('整屏滑动接入与手势避让', () => {
  it('App.vue 只在一级栏目底栏可见时启用，公开分享、独立页与图片详情不接管', () => {
    const app = source('./App.vue')
    expect(app).toContain("import { primarySwipePreview, usePrimarySectionSwipe } from './usePrimarySectionSwipe'")
    expect(app).toContain("import PrimarySectionPreview from './components/PrimarySectionPreview.vue'")
    expect(app).toContain("const primarySwipeEnabled = computed(() => Boolean(auth.user) && !route.meta.public && !route.meta.standalone && !imageDetailRoute.value)")
    expect(app).toContain('usePrimarySectionSwipe(primarySwipeEnabled)')
    expect(app).toContain('class="primary-swipe-preview"')
    expect(app).toContain('v-if="primarySwipePreview.active && primarySwipePreview.path"')
    expect(app).toContain('<PrimarySectionPreview :key="primarySwipePreview.path" :path="primarySwipePreview.path" />')
    expect(app).toContain('inert')
  })

  it('全局手势监听单指起止点，让出聚焦输入、真正横拖控件、弹层、日历与横滚区域，并支持排队与回弹接管', () => {
    const swipe = source('./usePrimarySectionSwipe.ts')
    expect(swipe).toContain("document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })")
    expect(swipe).toContain("document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })")
    expect(swipe).toContain("document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })")
    expect(swipe).toContain("document.addEventListener('click', onClickCapture, true)")
    expect(swipe).not.toContain("'input', 'textarea', 'select', 'button', 'label'")
    expect(swipe).toContain("'textarea', 'input[type=\"range\"]', '[contenteditable=\"true\"]', '[role=\"slider\"]'")
    expect(swipe).toContain("active.matches('input, textarea, select, [contenteditable=\"true\"]')")
    expect(swipe).toContain("'[role=\"dialog\"]'")
    expect(swipe).toContain("'.el-overlay', '.el-popper', '.el-dialog', '.el-message-box'")
    expect(swipe).toContain("'.calendar-search', '.calendar-jump-layer', '.gallery-sort-menu', '.gallery-sort-backdrop'")
    expect(swipe).toContain("'[data-route-swipe-ignore]'")
    expect(swipe).toContain("const surface = target.closest<HTMLElement>('.content-zoom-surface')")
    expect(swipe).toContain("Number(surface.style.zoom || 1) > 1")
    expect(swipe).toContain("node.scrollWidth > node.clientWidth + 2")
    expect(swipe).toContain('const DIRECTION_LOCK_DISTANCE = 8')
    expect(swipe).toContain('const VERTICAL_CANCEL_DISTANCE = 14')
    expect(swipe).toContain("Math.abs(dy) > VERTICAL_CANCEL_DISTANCE && Math.abs(dy) > Math.abs(dx) * DIRECTION_RATIO")
    expect(swipe).toContain('export const primarySwipePreview = reactive')
    expect(swipe).toContain('frame.style.transform = `translate3d(${offset}px, 0, 0)`')
    expect(swipe).toContain('showPreview(direction, target)')
    expect(swipe).toContain('restoreFrame(current)')
    expect(swipe).toContain('RESTORE_DURATION_MS = 190')
    expect(swipe).toContain('function cancelRestore(): void')
    expect(swipe).toContain('if (restoring) cancelRestore()')
    expect(swipe).toContain('const NAVIGATION_RELEASE_MS = PREVIEW_SLIDE_MS + 20')
    expect(swipe).toContain('let pendingSwipe: PendingSwipe | null = null')
    expect(swipe).toContain('let queuedSwipe: { direction: -1 | 1; at: number } | null = null')
    expect(swipe).toContain('function executeQueuedSwipe(direction: -1 | 1): void')
    expect(swipe).toContain('executeQueuedSwipe(queued.direction)')
    expect(swipe).toContain('void router.push(target).finally(releaseNavigationAfterTransition)')
    expect(swipe).toContain("if (event.cancelable) event.preventDefault()")
    expect(swipe).toContain('armClickSuppression()')
    expect(swipe).toContain('navigationDrawer.progress > 0 || navigationDrawer.dragging')
    expect(swipe).toContain('void router.push(target)')
    expect(swipe).toContain('queueRouteSwipe(direction, 0, true)')
    expect(swipe).toContain('queueRouteSwipe(direction, current.frame ? offset : 0)')
    expect(swipe).toContain('const livePreview = Boolean(current.frame && preview && primarySwipePreview.active)')
    expect(swipe).toContain("preview.style.zIndex = '2'")
    expect(swipe).toContain('frame.style.transition = `transform ${PREVIEW_SLIDE_MS}ms ${PREVIEW_SLIDE_EASE}`')
    expect(swipe).toContain('preview.style.transition = `transform ${PREVIEW_SLIDE_MS}ms ${PREVIEW_SLIDE_EASE}`')
    expect(swipe).toContain('schedulePreviewHide(NAVIGATION_RELEASE_MS)')
    expect(swipe).toContain("window.addEventListener('resize', onResize)")
  })

  it('图库左滑不再进入拍摄统计；抽屉只在左边缘右滑打开，拍摄统计保留抽屉入口', () => {
    const gallery = source('./views/GalleryPage.vue')
    const header = source('./components/AppHeader.vue')
    const statistics = source('./views/InspirationStatisticsPage.vue')
    expect(gallery).not.toContain("useGallerySectionSwipe(galleryRoot, 'list')")
    expect(statistics).toContain("useGallerySectionSwipe(sectionRoot, 'statistics')")
    expect(header).toContain('const DRAWER_EDGE = 28')
    expect(header).toContain('if (!isDrawer.value && point.clientX > DRAWER_EDGE) return')
    expect(header).toContain('to="/inspirations/statistics"')
    expect(header).toContain("t('statistics.title')")
  })

  it('关闭浏览器横向回弹，首尾滑动不触发系统前进/后退手势', () => {
    const styles = source('./style.css')
    expect(styles).toContain('html, body { overscroll-behavior-x: none; }')
  })

  it('路由进入/离开按滑动方向横向衔接，普通点击仍保持原有页面动效', () => {
    const motion = source('./motion/navigationMotion.ts')
    const planning = source('./motion/routeMotion.ts')
    expect(motion).toContain("import { planRouteMotion, type MotionRoute, type RouteMotion, type SharedOrigin } from './routeMotion'")
    expect(motion).toContain("let queuedSwipeDirection: -1 | 0 | 1 = 0")
    expect(motion).toContain('export function queueRouteSwipe(direction: -1 | 1, offset = 0, livePreview = false): void')
    expect(motion).toContain('const swipeDirection = queuedSwipeDirection')
    expect(motion).toContain("function runSwipeEnter(element: HTMLElement, done: () => void, kind: 'slide-next' | 'slide-prev')")
    expect(motion).toContain('const startX = pendingSwipeOffset + direction * window.innerWidth')
    expect(motion).toContain('duration: 0.32')
    expect(motion).toContain("ease: 'expo.out'")
    expect(motion).toContain('let queuedSwipeOffset = 0')
    expect(motion).toContain('let queuedSwipeLive = false')
    expect(motion).toContain("pendingMotion.kind === 'live-next' || pendingMotion.kind === 'live-prev'")
    expect(planning).toContain("| { kind: 'slide-next' }")
    expect(planning).toContain('swipeDirection: -1 | 0 | 1 = 0')
    expect(planning).toContain("if (swipeDirection === 1) return { kind: 'slide-next' }")
  })
})
