/** 策划脚本模块支持的页面矩阵；有且仅有 1x2、2x2、3x3 三档。 */
export type ProjectScriptLayoutKey = '1x2' | '2x2' | '3x3'

export interface ProjectScriptLayout {
  key: ProjectScriptLayoutKey
  columns: number
  rows: number
  perPage: number
  /** 中英文文案键；三档矩阵在两种语言中显示相同的 1×2 / 2×2 / 3×3。 */
  labelKey: string
  /** 无障碍说明键，描述每页展示的图片块数量。 */
  descriptionKey: string
}

/** 页面矩阵按展示数量从少到多排列；捏合放大向左、缩小向右。 */
export const PROJECT_SCRIPT_LAYOUTS: readonly ProjectScriptLayout[] = [
  { key: '1x2', columns: 1, rows: 2, perPage: 2, labelKey: 'projectPreview.layout1x2', descriptionKey: 'projectPreview.layout1x2Hint' },
  { key: '2x2', columns: 2, rows: 2, perPage: 4, labelKey: 'projectPreview.layout2x2', descriptionKey: 'projectPreview.layout2x2Hint' },
  { key: '3x3', columns: 3, rows: 3, perPage: 9, labelKey: 'projectPreview.layout3x3', descriptionKey: 'projectPreview.layout3x3Hint' },
] as const

/** 进入策划详情默认使用 1 列 × 2 行，一页展示两张图片块。 */
export const DEFAULT_PROJECT_SCRIPT_LAYOUT = 0

/** 脚本模块翻页时两页之间的像素间距，与样式变量 --script-page-gap 保持一致。 */
export const PROJECT_SCRIPT_PAGE_GAP = 12

/** 捏合放大到该比例以上时减少每页展示数量；缩小到该比例以下时增加展示数量。 */
export const PINCH_LAYOUT_ZOOM_IN_RATIO = 1.08
export const PINCH_LAYOUT_ZOOM_OUT_RATIO = 0.92

/** 至少翻过一页宽度的该比例，或快速轻扫时才翻到相邻页。 */
export const SWIPE_PAGE_THRESHOLD_RATIO = 0.18
export const SWIPE_PAGE_MIN_START_PX = 8
export const SWIPE_VELOCITY_THRESHOLD = 0.38

/** 返回指定页矩阵，非法索引回退到默认 1x2。 */
export function projectScriptLayout(index: number): ProjectScriptLayout {
  return PROJECT_SCRIPT_LAYOUTS[index] ?? PROJECT_SCRIPT_LAYOUTS[DEFAULT_PROJECT_SCRIPT_LAYOUT]
}

/** 没有图片时仍保留一个空页容器，避免翻页计算出现 0 页。 */
export function projectScriptPageCount(itemCount: number, layoutIndex: number): number {
  const perPage = projectScriptLayout(layoutIndex).perPage
  return Math.max(1, Math.ceil(Math.max(0, itemCount) / perPage))
}

/** 将页码收敛到 [0, pageCount - 1]，非法数字回退到第一页。 */
export function clampProjectScriptPage(pageIndex: number, itemCount: number, layoutIndex: number): number {
  const lastPage = projectScriptPageCount(itemCount, layoutIndex) - 1
  if (!Number.isFinite(pageIndex) || pageIndex < 0) return 0
  return Math.min(Math.floor(pageIndex), lastPage)
}

/** 取出某一页的连续条目；越界页返回空数组。 */
export function projectScriptPageItems<T>(items: readonly T[], pageIndex: number, layoutIndex: number): T[] {
  if (!Number.isFinite(pageIndex) || pageIndex < 0 || pageIndex >= projectScriptPageCount(items.length, layoutIndex)) return []
  const { perPage } = projectScriptLayout(layoutIndex)
  const start = Math.floor(pageIndex) * perPage
  return items.slice(start, start + perPage)
}

/**
 * 切换页面矩阵时保持当前页第一张图片的位置。
 * 例如 1x2 的第 2 页（第 3、4 张）切到 2x2 后落到第 1 页，仍从原图片附近开始展示。
 */
export function projectScriptPageForFirstItem(firstItemIndex: number, layoutIndex: number): number {
  const { perPage } = projectScriptLayout(layoutIndex)
  if (!Number.isFinite(firstItemIndex) || firstItemIndex <= 0) return 0
  return Math.floor(firstItemIndex / perPage)
}

/**
 * 根据一次捏合手势相对起点的距离比例计算新矩阵索引。
 * 放大手势（比例 > 1）减少每页数量，缩小手势（比例 < 1）增加每页数量；每次最多移动一档。
 * 调用方在矩阵变化后重置捏合基线，才能在同一次连续手势中继续跨档。
 */
export function nextProjectScriptLayoutForPinch(currentIndex: number, scaleRatio: number): number {
  if (!Number.isFinite(scaleRatio) || scaleRatio <= 0) return currentIndex
  const lastIndex = PROJECT_SCRIPT_LAYOUTS.length - 1
  if (scaleRatio >= PINCH_LAYOUT_ZOOM_IN_RATIO) return Math.max(0, currentIndex - 1)
  if (scaleRatio <= PINCH_LAYOUT_ZOOM_OUT_RATIO) return Math.min(lastIndex, currentIndex + 1)
  return currentIndex
}

/**
 * 松手后根据拖动距离和速度决定停留页。
 * deltaX 为相对按下时的水平位移（向左为负）；velocity 为 px/ms（向左为负）。
 * 只允许翻到相邻页，越界时停留在当前页；返回最终页码，调用方负责吸附动画与预加载。
 */
export function projectScriptPageAfterSwipe(
  currentPage: number,
  pageCount: number,
  deltaX: number,
  viewportWidth: number,
  velocity = 0,
): number {
  const safePage = Math.max(0, Math.min(currentPage, Math.max(0, pageCount - 1)))
  if (pageCount <= 1) return 0
  const width = Math.max(1, viewportWidth)
  const threshold = Math.max(24, width * SWIPE_PAGE_THRESHOLD_RATIO)
  const fastLeft = velocity < -SWIPE_VELOCITY_THRESHOLD && deltaX < -12
  const fastRight = velocity > SWIPE_VELOCITY_THRESHOLD && deltaX > 12
  let target = safePage
  if (deltaX <= -threshold || fastLeft) target = safePage + 1
  else if (deltaX >= threshold || fastRight) target = safePage - 1
  return Math.max(0, Math.min(pageCount - 1, target))
}

/** 首尾页继续向外拖动时使用阻尼系数，让手势跟手但不会露出空白。 */
export function projectScriptDragOffset(currentPage: number, pageCount: number, deltaX: number): number {
  if (pageCount <= 1) return deltaX * 0.28
  if (currentPage <= 0 && deltaX > 0) return deltaX * 0.28
  if (currentPage >= pageCount - 1 && deltaX < 0) return deltaX * 0.28
  return deltaX
}
