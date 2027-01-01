import { SWIPE_DISTANCE_MIN_PX } from '../swipeSensitivity'

/** 大图预览的水平滑动判定：只接受单指、短时间、横向占优的滑动，避免误触垂直滚动。 */
export interface SwipePoint {
  x: number
  y: number
  time: number
}

export interface SwipeOptions {
  threshold?: number
  maxDuration?: number
  verticalRatio?: number
}

/**
 * 返回 next（向左滑）或 previous（向右滑）；不满足条件返回 null。
 * 默认只要求轻轻划过 16px（与全站短划灵敏度一致），仍限制最长时长和纵向占优。
 */
export function detectHorizontalSwipe(start: SwipePoint, end: SwipePoint, options: SwipeOptions = {}): 'next' | 'previous' | null {
  const threshold = options.threshold ?? SWIPE_DISTANCE_MIN_PX
  const maxDuration = options.maxDuration ?? 800
  const verticalRatio = options.verticalRatio ?? 0.8
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (end.time - start.time > maxDuration) return null
  if (Math.abs(dx) < threshold) return null
  if (Math.abs(dy) > Math.abs(dx) * verticalRatio) return null
  return dx < 0 ? 'next' : 'previous'
}
