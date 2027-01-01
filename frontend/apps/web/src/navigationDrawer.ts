import { reactive } from 'vue'

/** 跨顶栏与独立模块共享抽屉进度；只保存界面状态，不保存账号或业务数据。 */
export const navigationDrawer = reactive({ progress: 0, dragging: false })

/** 拖拽中的逐帧进度只写 CSS 变量，不触发 Vue 响应式重渲染；结束时再同步回 reactive 状态。 */
export function setDrawerDragProgress(progress: number): void {
  if (typeof document !== 'undefined') document.documentElement.style.setProperty('--drawer-progress', String(Math.max(0, Math.min(1, progress))))
}

/** 按钮和路由变化使用明确终态；拖动期间由单指手势直接更新0至1的进度。 */
export function setNavigationDrawer(open: boolean): void {
  navigationDrawer.dragging = false
  navigationDrawer.progress = open ? 1 : 0
  setDrawerDragProgress(navigationDrawer.progress)
}
/** 以位移比例判定松手后的终态，避免轻微抖动打开菜单。 */
export function drawerRelease(progress: number, opening: boolean): boolean { return opening ? progress >= 0.3 : progress >= 0.7 }

/** 仅列表与概览接管右划；详情、编辑和公开分享保留自己的交互。 */
export const drawerListRoutes = new Set(['collage', 'gallery', 'inspiration-statistics', 'portfolios', 'projects', 'project-reviews', 'ledger', 'schedule', 'plans', 'messages', 'planning-messages', 'profile', 'spaces', 'organizations', 'organization-console', 'atelier-console', 'delivery', 'delivery-tasks'])
