/**
 * 页面、图片、月份与脚本翻页共用的横向切换灵敏度。
 *
 * 用户只需轻轻短划即可切换，不再要求拖过较大距离；各翻页组件共用同一组阈值，
 * 避免图库详情、日历、脚本与上传预览出现不同手感。
 */

/** 正常切换所需的位移比例：容器宽度的 8%。 */
export const SWIPE_DISTANCE_RATIO = 0.08

/** 距离阈值下限；即使容器很窄，移动 16px 也能切换。 */
export const SWIPE_DISTANCE_MIN_PX = 16

/** 快速轻扫所需的最小总位移；与方向锁定距离一致，短促轻划不会因距离不足被忽略。 */
export const SWIPE_FLICK_MIN_PX = 8

/** 轻扫速度阈值（px/ms）；同时要求方向正确和达到最小位移，避免停住的手指误切换。 */
export const SWIPE_FLICK_VELOCITY = 0.18

/** 横向方向锁定距离：位移达到该值才接管手势，既尽早跟手又不抢走点击。 */
export const SWIPE_DIRECTION_LOCK_PX = 8

/** 横向方向判定比例：横向位移需大于纵向位移的一定倍数，避免斜向滚动误触。 */
export const SWIPE_AXIS_RATIO = 1.25

/** 最后移动后停顿超过该时长，松手时不再把旧速度当作轻扫。 */
export const SWIPE_HELD_STILL_MS = 90

/**
 * 按视口宽度计算滑动距离阈值。
 * @param viewportWidth 当前翻页容器或视口宽度（px）
 * @param max 可选上限；整页切换在宽屏上限制最大位移，避免需要拖很长距离
 */
export function swipeDistanceThreshold(viewportWidth: number, max = Number.POSITIVE_INFINITY): number {
  const width = Number.isFinite(viewportWidth) ? Math.max(0, viewportWidth) : 0
  const cap = Number.isFinite(max) && max > 0 ? max : Number.POSITIVE_INFINITY
  return Math.min(cap, Math.max(SWIPE_DISTANCE_MIN_PX, width * SWIPE_DISTANCE_RATIO))
}

/**
 * 松手后的翻页方向。
 *
 * @param deltaX 相对按下时的水平位移，向左为负
 * @param viewportWidth 容器宽度（px）
 * @param velocity 最近一次移动的水平速度（px/ms，向左为负）；停顿超过
 *   {@link SWIPE_HELD_STILL_MS} 后调用方应传 0
 * @returns +1 下一张/页/月（向左滑），-1 上一张/页/月（向右滑），0 回弹
 *
 * 位移达到容器宽度 8%（至少 16px）即切换；位移至少 8px 且速度达到 0.18px/ms
 * 的轻扫也切换。只根据本函数判定方向和是否达到阈值，首尾边界与循环规则由调用方处理。
 */
export function pagerSwipeDirection(deltaX: number, viewportWidth: number, velocity = 0): -1 | 0 | 1 {
  if (!Number.isFinite(deltaX)) return 0
  const threshold = swipeDistanceThreshold(viewportWidth)
  const speed = Number.isFinite(velocity) ? velocity : 0
  if (deltaX <= -threshold || (speed <= -SWIPE_FLICK_VELOCITY && deltaX <= -SWIPE_FLICK_MIN_PX)) return 1
  if (deltaX >= threshold || (speed >= SWIPE_FLICK_VELOCITY && deltaX >= SWIPE_FLICK_MIN_PX)) return -1
  return 0
}
