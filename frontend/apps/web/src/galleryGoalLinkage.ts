import type { InspirationDay, InspirationGoalStatus } from './api/types'

/** 日历统一使用的每日存图结果；目标胶囊、日期格、进度线与跳转面板都从这里取数。 */
export interface GalleryDayGoalView {
  /** 当日成功存图次数；活动行缺失时退回当前图片汇总。 */
  saved: number
  /** 当日目标快照；快照缺失且目标启用时退回当前每日目标，未启用为 0。 */
  target: number
  /** 0～1 的完成比例，仅用于进度环与细线，避免超额后超出可见范围。 */
  progress: number
  /** 是否达到当日目标；删除图片不回减 saved，达标状态也不会回退。 */
  achieved: boolean
}

/** 非负整数计数；接口异常、负数和小数都收口为 0 或向下取整，避免污染显示与比例。 */
function safeCount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/** 目标胶囊跟随的日期：有单日筛选时跟随该日，未选日期或区间筛选时跟随今天。 */
export function galleryGoalFocusDay(selectedDate: string, today: string): string {
  return selectedDate || today
}

/**
 * 解析单日存图与目标进度，是日历所有相关数字的唯一口径。
 *
 * - 存图次数优先取活动行 `saved_count`（成功存入即计数，删除不回减）；旧数据或活动尚未返回时才使用当前图片汇总。
 * - 目标优先取活动行 `target` 快照；历史快照为空时，仅在当前目标已启用时回退当前目标，保证已启用的每日目标
 *   对早于启用日期的日历格、目标胶囊和跳转面板使用同一目标，而不是一处有目标、一处显示 0。
 * - 当前目标未启用且当日没有历史目标快照时，目标为 0，不显示进度环/细线，但仍保留当日存图次数。
 */
export function galleryDayGoalView(
  row: InspirationDay | undefined,
  currentImages: number,
  goal: InspirationGoalStatus['goal'] | undefined,
): GalleryDayGoalView {
  const saved = safeCount(row ? row.saved_count : currentImages)
  const snapshot = safeCount(row?.target)
  const fallback = goal?.enabled ? safeCount(goal.target) : 0
  const target = snapshot || fallback
  return {
    saved,
    target,
    progress: target > 0 ? Math.min(1, saved / target) : 0,
    achieved: target > 0 && saved >= target,
  }
}
