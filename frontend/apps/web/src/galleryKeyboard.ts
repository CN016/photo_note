/** 图库搜索与加号在软键盘上方定位时使用的根类名和 CSS 变量。 */
export const GALLERY_KEYBOARD_ACTIVE_CLASS = 'gallery-keyboard-active'
export const GALLERY_KEYBOARD_BOTTOM_VAR = '--gallery-keyboard-bottom'

/** 软键盘改变可视视口时，计算它实际遮挡布局视口底部的高度（像素）。 */
export function galleryKeyboardInset(innerHeight: number, viewport?: Pick<VisualViewport, 'height' | 'offsetTop'> | null): number {
  if (!viewport || !Number.isFinite(viewport.height)) return 0
  return Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop))
}

/**
 * 是否处于搜索输入法状态：
 * 既覆盖可视视口单独收缩的浏览器，也覆盖 Android 壳将布局视口整体缩小的情况；
 * 仅在搜索输入聚焦时成立，避免桌面缩放或页面滚动误触发。
 */
export function galleryKeyboardOpen(innerHeight: number, inset: number, baselineHeight: number, focused: boolean): boolean {
  return focused && (inset > 1 || baselineHeight - innerHeight > 80)
}
