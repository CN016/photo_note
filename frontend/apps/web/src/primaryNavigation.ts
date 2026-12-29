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

/** 触摸起点与终点；只取位置即可验证阈值与方向，不依赖具体 DOM 事件。 */
export interface PrimarySwipePoint {
  x: number
  y: number
}

/**
 * 将一次完整横向滑动解析为目标一级路径。
 *
 * - 向左滑（dx 为负）切换到下一个栏目，向右滑切换到上一个栏目；首尾不循环。
 * - 位移至少为“64px 与屏宽 16% 的较大值”，纵向位移不超过 48px，且横向位移至少为纵向的 1.4 倍；
 *   纵向滚动、轻微抖动与斜向手势一律不触发。
 * - 只接收单指触摸的起止点；多指、输入框、弹层与横向滚动容器由调用方在开始前排除。
 */
export function primarySwipeDestination(
  routeName: string | symbol | null | undefined,
  start: PrimarySwipePoint,
  end: PrimarySwipePoint,
  viewportWidth: number,
): string | undefined {
  const section = primarySectionForRouteName(routeName)
  if (!section) return undefined
  const dx = end.x - start.x
  const dy = end.y - start.y
  const threshold = Math.max(64, (Number.isFinite(viewportWidth) ? viewportWidth : 0) * 0.16)
  if (Math.abs(dx) < threshold || Math.abs(dy) > 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return undefined
  return primarySwipeTarget(section, dx < 0 ? 1 : -1)
}
