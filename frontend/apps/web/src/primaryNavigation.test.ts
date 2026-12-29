import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  PRIMARY_NAVIGATION,
  primarySectionForRouteName,
  primarySwipeDestination,
  primarySwipeTarget,
} from './primaryNavigation'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('一级栏目左右滑动导航', () => {
  it('底栏顺序固定为灵感库、策划、交付、我的，左右滑只切换相邻栏目且首尾不循环', () => {
    expect(PRIMARY_NAVIGATION.map(item => item.path)).toEqual(['/inspirations', '/projects', '/delivery', '/profile'])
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

  it('横向位移至少 64px 或屏宽 16%，纵向超过 48px 或斜向比例不足都不触发', () => {
    // 430px：阈值 max(64, 68.8)=68.8px。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 212, y: 300 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 211, y: 300 }, 430)).toBe('/projects')
    // 320px：阈值 64px，正好达到即可切换。
    expect(primarySwipeDestination('gallery', { x: 260, y: 300 }, { x: 196, y: 300 }, 320)).toBe('/projects')
    expect(primarySwipeDestination('gallery', { x: 260, y: 300 }, { x: 197, y: 300 }, 320)).toBeUndefined()
    // 纵向滚动或斜向拖拽不抢页面滚动。
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 150, y: 349 }, 430)).toBeUndefined()
    expect(primarySwipeDestination('gallery', { x: 280, y: 300 }, { x: 200, y: 350 }, 430)).toBeUndefined()
  })
})

describe('整屏滑动接入与手势避让', () => {
  it('App.vue 只在一级栏目底栏可见时启用，公开分享、独立页与图片详情不接管', () => {
    const app = source('./App.vue')
    expect(app).toContain("import { usePrimarySectionSwipe } from './usePrimarySectionSwipe'")
    expect(app).toContain("const primarySwipeEnabled = computed(() => Boolean(auth.user) && !route.meta.public && !route.meta.standalone && !imageDetailRoute.value)")
    expect(app).toContain('usePrimarySectionSwipe(primarySwipeEnabled)')
  })

  it('全局手势监听单指起止点，跳过输入、弹层、日历、图表横滚与已缩放画布，并在滑动后抑制一次点击', () => {
    const swipe = source('./usePrimarySectionSwipe.ts')
    expect(swipe).toContain("document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })")
    expect(swipe).toContain("document.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })")
    expect(swipe).toContain("document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })")
    expect(swipe).toContain("document.addEventListener('click', onClickCapture, true)")
    expect(swipe).toContain("'input', 'textarea', 'select', 'button', 'label'")
    expect(swipe).toContain("'[role=\"dialog\"]'")
    expect(swipe).toContain("'.el-overlay', '.el-popper', '.el-dialog', '.el-message-box'")
    expect(swipe).toContain("'.calendar-search', '.calendar-jump-layer', '.gallery-sort-menu', '.gallery-sort-backdrop'")
    expect(swipe).toContain("'[data-route-swipe-ignore]'")
    expect(swipe).toContain("const surface = target.closest<HTMLElement>('.content-zoom-surface')")
    expect(swipe).toContain("Number(surface.style.zoom || 1) > 1")
    expect(swipe).toContain("node.scrollWidth > node.clientWidth + 2")
    expect(swipe).toContain("Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)")
    expect(swipe).toContain("if (event.cancelable) event.preventDefault()")
    expect(swipe).toContain('armClickSuppression()')
    expect(swipe).toContain('navigationDrawer.progress > 0 || navigationDrawer.dragging')
    expect(swipe).toContain('void router.push(target)')
    expect(swipe).toContain('queueRouteSwipe(touch.clientX < gesture.x ? 1 : -1)')
    expect(swipe).toContain("window.addEventListener('resize', cancel)")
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
    expect(motion).toContain('export function queueRouteSwipe(direction: -1 | 1): void')
    expect(motion).toContain('const swipeDirection = queuedSwipeDirection')
    expect(motion).toContain("function runSwipeEnter(element: HTMLElement, done: () => void, kind: 'slide-next' | 'slide-prev')")
    expect(motion).toContain("pendingMotion.kind === 'slide-next' ? 28 : -28")
    expect(planning).toContain("| { kind: 'slide-next' }")
    expect(planning).toContain('swipeDirection: -1 | 0 | 1 = 0')
    expect(planning).toContain("if (swipeDirection === 1) return { kind: 'slide-next' }")
  })
})
