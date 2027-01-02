/** 图库进入时的默认列数；参考图要求默认一行五张，双指缩放和窗口变化以该列数为基准。 */
export const DEFAULT_GALLERY_COLUMNS = 5
/** 图库缩略图默认圆角，使用小圆角保留照片面积而不是形成大卡片轮廓。 */
export const GALLERY_THUMBNAIL_RADIUS = 12
/** 桌面五列网格的缩略图间距。 */
export const GALLERY_GRID_GAP = 8
/** 手机五列网格的缩略图间距；按设备像素比放大后仍保持紧凑。 */
export const GALLERY_MOBILE_GRID_GAP = 6
/** 双指缩放允许吸附的列数档位；40 张一行是允许的最细列。 */
export const GALLERY_COLUMN_STEPS = [1, 2, 3, 4, 5, 10, 20, 30, 40] as const

/** 20/30/40 列点击时跳到 5 列；兼容旧 35 列状态。1～10 列点击直接进入图片预览。 */
const GALLERY_CLICK_ZOOM_TARGETS: Readonly<Record<number, number>> = { 20: 5, 30: 5, 35: 5, 40: 5 }

/**
 * 返回密集细列点击图片时应跳到的列数；普通列直接预览时返回 null。
 * 例如 40 列点击后跳到 5 列，30 列点击后也跳到 5 列。
 */
export function galleryClickZoomTarget(columns: number): number | null {
  return GALLERY_CLICK_ZOOM_TARGETS[columns] ?? null
}

/** 密集档展开时，在目标行上下尽量保留的完整行数；手机五列通常同时显示约九行。 */
const GALLERY_FOCUS_CONTEXT_ROWS = 4

/**
 * 将密集档点击的图片移到五列网格中可呈现上下文的中间行第三列，作为展开后的视觉中心。
 *
 * 只移动目标图片本身，其余图片保持原有相对顺序，因此不会改动筛选、排序或分页数据。
 * 目标原行若离列表首尾太近，就移到仍能保留上下各若干行的中间位置，避免展开后只能贴边；
 * 列表不足三行时退化为使用可见的中间行。总图片不足三张时无法形成中间列，保持原顺序。
 *
 * @param items 已加载并按当前排序排列的图片
 * @param targetID 被点击图片的 business_id
 * @param columns 展开后的列数，密集档展开固定为五列
 * @param contextRows 目标行上下尽量保留的完整行数
 * @returns 仅用于当前渲染的新数组；目标图片位于中间行的第三列
 */
export function galleryFocusRowOrder<T extends { business_id: string }>(
  items: readonly T[],
  targetID: string,
  columns: number = DEFAULT_GALLERY_COLUMNS,
  contextRows: number = GALLERY_FOCUS_CONTEXT_ROWS,
): T[] {
  const targetIndex = items.findIndex(item => item.business_id === targetID)
  if (targetIndex < 0 || columns < 3) return [...items]
  const totalRows = Math.ceil(items.length / columns)
  const originalRow = Math.floor(targetIndex / columns)
  // 可用上下文行不能超过整张网格上下能均分的行数；列表只有一两行时 rowsAround 为 0。
  const rowsAround = Math.min(Math.max(0, contextRows), Math.floor((totalRows - 1) / 2))
  let focusRow = Math.min(Math.max(originalRow, rowsAround), totalRows - 1 - rowsAround)
  let insertIndex = focusRow * columns + 2
  // 列表只有一两行时，末尾残行可能不足三张；向前借用一行，避免目标退到第二列。
  if (insertIndex >= items.length) {
    focusRow -= 1
    insertIndex = focusRow * columns + 2
    if (focusRow < 0 || insertIndex >= items.length) return [...items]
  }
  if (insertIndex === targetIndex) return [...items]
  const ordered = [...items]
  const [target] = ordered.splice(targetIndex, 1)
  ordered.splice(insertIndex, 0, target)
  return ordered
}

/**
 * 将连续缩放结果吸附到最近的产品列数档位。
 *
 * @param desired 根据缩放手势得到的理想列数
 * @returns 最接近的允许列数；非法值回退到默认五列
 */
export function nearestGalleryColumnCount(desired: number): number {
  if (!Number.isFinite(desired) || desired <= 0) return DEFAULT_GALLERY_COLUMNS
  return GALLERY_COLUMN_STEPS.reduce(
    (best, candidate) => Math.abs(candidate - desired) < Math.abs(best - desired) ? candidate : best,
    GALLERY_COLUMN_STEPS[0],
  )
}
