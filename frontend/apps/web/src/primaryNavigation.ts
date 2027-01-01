import { SWIPE_FLICK_MIN_PX, SWIPE_FLICK_VELOCITY, swipeDistanceThreshold } from './swipeSensitivity'

/** 四个一级栏目及其左右滑动顺序；路由与触摸手势共用同一份定义，避免导航顺序漂移。 */
export type PrimarySection = 'inspirations' | 'projects' | 'delivery' | 'profile'

export interface PrimaryNavigationItem {
  section: PrimarySection
  path: string
}

/** 一级底栏从左到右的顺序：灵感库、策划、交付、我的。 */
export const PRIMARY_NAVIGATION: readonly PrimaryNavigationItem[] = [
  { section: 'inspirations', path: '/inspirations' },
  { section: 'projects', path: '/projects' },
  { section: 'delivery', path: '/delivery' },
  { section: 'profile', path: '/profile' },
] as const

/**
 * 路由名称归属的一级栏目；子页面沿用其栏目，详情/编辑页是否允许滑动由调用方再按 standalone 等元信息过滤。
 * 未列入的页面（如共享、设置或独立工作台）不参与一级栏目滑动。
 */
const ROUTE_SECTIONS: Record<string, PrimarySection> = {
  gallery: 'inspirations',
  'new-inspiration': 'inspirations',
  'inspiration-statistics': 'inspirations',
  'edit-inspiration': 'inspirations',
  projects: 'projects',
  'project-reviews': 'projects',
  'project-review-editor': 'projects',
  'project-preview': 'projects',
  'project-shoot-plan': 'projects',
  delivery: 'delivery',
  'delivery-tasks': 'delivery',
  'delivery-task': 'delivery',
  portfolios: 'delivery',
  'portfolio-detail': 'delivery',
  profile: 'profile',
  ledger: 'profile',
  messages: 'profile',
  'planning-messages': 'profile',
}

/** 读取路由名称对应的一级栏目；未知名称返回 undefined，避免把无关页面误当成底栏页面。 */
export function primarySectionForRouteName(name: string | symbol | null | undefined): PrimarySection | undefined {
  return typeof name === 'string' ? ROUTE_SECTIONS[name] : undefined
}

/** 按一级底栏顺序返回相邻栏目路径；首尾不循环，返回 undefined 表示已经到边界。 */
export function primarySwipeTarget(section: PrimarySection, direction: -1 | 1): string | undefined {
  const index = PRIMARY_NAVIGATION.findIndex(item => item.section === section)
  if (index < 0) return undefined
  const target = PRIMARY_NAVIGATION[index + direction]
  return target?.path
}

/** 按底栏目标路径反查栏目，供滑动预览显示目标栏目名称与图标。 */
export function primarySectionForNavigationPath(path: string): PrimarySection | undefined {
  return PRIMARY_NAVIGATION.find(item => item.path === path)?.section
}

/** 触摸起点与终点；只取位置即可验证阈值与方向，不依赖具体 DOM 事件。 */
export interface PrimarySwipePoint {
  x: number
  y: number
}

/**
 * 将一次完整横向滑动解析为目标一级路径。
 *
 * - 向左滑（dx 为负）切换到下一个栏目，向右滑切换到上一个栏目；首尾不循环。
 * - 距离阈值为屏宽 8%（至少 16px，宽屏最多 56px）；达到阈值即切换，不到阈值时快速轻扫
 *   （8px 以上、280ms 内、速度至少 0.18px/ms）也会切换，轻轻短划即可换页。
 * - 纵向位移不超过 44px，且横向位移至少为纵向的 1.2 倍；纵向滚动、慢速短拖与斜向手势不触发。
 * - 只接收单指触摸的起止点；多指、输入框、弹层与横向滚动容器由调用方在开始前排除。
 */
export function primarySwipeDestination(
  routeName: string | symbol | null | undefined,
  start: PrimarySwipePoint,
  end: PrimarySwipePoint,
  viewportWidth: number,
  durationMs = 1000,
): string | undefined {
  const section = primarySectionForRouteName(routeName)
  if (!section) return undefined
  const dx = end.x - start.x
  const dy = end.y - start.y
  const absDx = Math.abs(dx)
  const absDy = Math.abs(dy)
  const width = Number.isFinite(viewportWidth) ? viewportWidth : 0
  const threshold = swipeDistanceThreshold(width, 56)
  if (absDy > 44 || absDx < absDy * 1.2) return undefined
  const safeDuration = Math.max(1, Number.isFinite(durationMs) ? durationMs : 1000)
  const reachedDistance = absDx >= threshold
  const quickFlick = absDx >= SWIPE_FLICK_MIN_PX && safeDuration <= 280 && absDx / safeDuration >= SWIPE_FLICK_VELOCITY
  if (!reachedDistance && !quickFlick) return undefined
  return primarySwipeTarget(section, dx < 0 ? 1 : -1)
}
