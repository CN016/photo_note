/** 图库进入时的默认列数；参考图要求默认一行五张，双指缩放和窗口变化以该列数为基准。 */
export const DEFAULT_GALLERY_COLUMNS = 5
/** 图库缩略图默认圆角，使用小圆角保留照片面积而不是形成大卡片轮廓。 */
export const GALLERY_THUMBNAIL_RADIUS = 3
/** 桌面五列网格的缩略图间距。 */
export const GALLERY_GRID_GAP = 6
/** 手机五列网格的缩略图间距；按设备像素比放大后仍保持紧凑。 */
export const GALLERY_MOBILE_GRID_GAP = 4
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
