/**
 * 服务端 files.thumbnails 默认最长边为 384px；配置调整时该阈值仍偏保守，
 * 只会让大图格更早改用原图，不会让照片被放大发糊。
 */
export const THUMBNAIL_SOURCE_MAX_DIMENSION = 384

/** 允许的轻微放大误差，避免为几百分之一的尺寸差重复下载原图。 */
const UPSCALE_TOLERANCE = 1.02

/**
 * 判断图库缩略图是否已经不够清晰。
 *
 * 先按显示框的设备像素尺寸与缩略图最长边比较；即使显示框未超过最长边，
 * 横图被 object-fit: cover 裁进竖框时也可能被放大。此时需要覆盖到显示框
 * 所需的实际像素，才能保证用户看到的图片没有因放大而发糊。
 *
 * @param frameWidthCss 缩略图显示框的 CSS 宽度
 * @param frameHeightCss 缩略图显示框的 CSS 高度
 * @param devicePixelRatio 设备像素比，非法值按 1 处理
 * @param thumbnailWidth 已加载缩略图的自然宽度，未知时传 0
 * @param thumbnailHeight 已加载缩略图的自然高度，未知时传 0
 * @param sourceMaxDimension 服务端缩略图最长边上限
 * @returns true 表示缩略图会被放大，应换用原图
 */
export function thumbnailNeedsOriginalResolution(
  frameWidthCss: number,
  frameHeightCss: number,
  devicePixelRatio: number,
  thumbnailWidth = 0,
  thumbnailHeight = 0,
  sourceMaxDimension = THUMBNAIL_SOURCE_MAX_DIMENSION,
): boolean {
  if (!Number.isFinite(frameWidthCss) || !Number.isFinite(frameHeightCss) || frameWidthCss <= 0 || frameHeightCss <= 0) return false
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  const width = frameWidthCss * dpr
  const height = frameHeightCss * dpr
  if (Math.max(width, height) > sourceMaxDimension) return true
  if (!Number.isFinite(thumbnailWidth) || !Number.isFinite(thumbnailHeight) || thumbnailWidth <= 0 || thumbnailHeight <= 0) return false
  // object-fit: cover 的放大倍数；只要任一方向被放大超过容差，原缩略图就会发糊。
  return Math.max(width / thumbnailWidth, height / thumbnailHeight) > UPSCALE_TOLERANCE
}
