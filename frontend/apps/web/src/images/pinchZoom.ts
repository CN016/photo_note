/**
 * 双指查看器的几何参数只依赖视口和画布边界。
 * 独立成纯函数后可以在不启动浏览器的情况下验证跟手比例、居中进度和缩放上限。
 */
export interface ZoomRect {
  left: number
  top: number
  width: number
  height: number
}

export interface ZoomViewport {
  width: number
  height: number
}

export interface PinchPoints {
  distance: number
  x: number
  y: number
}

export interface PinchFrame {
  scale: number
  x: number
  y: number
  progress: number
  targetScale: number
}

/** 让常见竖图和横图都能产生可感知的放大过程。 */
export const MIN_PINCH_ZOOM_SCALE = 1.35
/** 手指继续分开时允许超过全屏阈值，但仍限制单帧几何规模，避免异常触控数据撑爆画布。 */
export const MAX_PINCH_ZOOM_SCALE = 4
export const PINCH_FULLSCREEN_THRESHOLD = 0.96
/** 全屏双指收拢到接近详情原尺寸时返回详情页，避免停在既非全屏也非详情的中间状态。 */
export const PINCH_RETURN_SCALE = 1.18
/** 全屏查看允许在首次全屏比例基础上继续放大，但限制单帧几何规模。 */
export const MAX_FULLSCREEN_ZOOM_SCALE = 8

/** 全屏查看的平移和缩放结果；x/y 仍相对原详情画布矩形。 */
export interface FullscreenFrame {
  scale: number
  x: number
  y: number
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, Number.isFinite(value) ? value : minimum))
}

/** 双指距离为 0 时返回 0，由调用方忽略无效手势，避免除零。 */
export function pointDistance(first: { x: number; y: number }, second: { x: number; y: number }): number {
  return Math.hypot(first.x - second.x, first.y - second.y)
}

/** 以源画布实际栅格边界计算视觉全屏比例；短边也至少提供一次清晰放大。 */
export function pinchTargetScale(source: ZoomRect, viewport: ZoomViewport): number {
  const fit = Math.min(viewport.width / Math.max(1, source.width), viewport.height / Math.max(1, source.height))
  return clamp(fit, MIN_PINCH_ZOOM_SCALE, MAX_PINCH_ZOOM_SCALE)
}

/**
 * 图片按双指距离连续缩放，并跟随双指中心移动；接近全屏时逐步把图片中心移到视口中心。
 * 返回的进度只决定背景和居中程度，scale 本身始终直接对应手指距离，因此不会在阈值处突跳。
 */
export function pinchZoomFrame(
  source: ZoomRect,
  viewport: ZoomViewport,
  start: PinchPoints,
  current: PinchPoints,
): PinchFrame {
  const targetScale = pinchTargetScale(source, viewport)
  const scale = clamp(current.distance / Math.max(1, start.distance), 1, MAX_PINCH_ZOOM_SCALE)
  const progress = targetScale <= 1 ? 1 : clamp((scale - 1) / (targetScale - 1), 0, 1)
  const sourceCenterX = source.left + source.width / 2
  const sourceCenterY = source.top + source.height / 2

  // 把起始双指中心换算成图片本地坐标。缩放后让该点贴近当前双指中心，再按进度移向屏幕中心。
  const localPinchX = start.x - sourceCenterX
  const localPinchY = start.y - sourceCenterY
  const followX = current.x - sourceCenterX - localPinchX * scale
  const followY = current.y - sourceCenterY - localPinchY * scale
  const centeredX = viewport.width / 2 - sourceCenterX
  const centeredY = viewport.height / 2 - sourceCenterY

  return {
    scale,
    x: followX + (centeredX - followX) * progress,
    y: followY + (centeredY - followY) * progress,
    progress,
    targetScale,
  }
}

/**
 * 全屏层的双指收拢仍以当前全屏比例为起点，按手指距离连续缩小，并始终围绕视口中心收拢。
 * 调用方在比例接近详情原图尺寸时退出全屏，其余情况抬手后回到全屏基准比例。
 */
export function pinchReturnFrame(
  source: ZoomRect,
  viewport: ZoomViewport,
  fullscreenScale: number,
  start: PinchPoints,
  current: PinchPoints,
): PinchFrame {
  const targetScale = pinchTargetScale(source, viewport)
  const ratio = current.distance / Math.max(1, start.distance)
  const scale = clamp(fullscreenScale * ratio, 1, MAX_PINCH_ZOOM_SCALE)
  const progress = targetScale <= 1 ? 1 : clamp((scale - 1) / (targetScale - 1), 0, 1)
  const sourceCenterX = source.left + source.width / 2
  const sourceCenterY = source.top + source.height / 2

  return {
    scale,
    x: viewport.width / 2 - sourceCenterX,
    y: viewport.height / 2 - sourceCenterY,
    progress,
    targetScale,
  }
}

/** 缩到接近详情原尺寸后退出全屏，避免用户必须把双指完全并拢。 */
export function shouldReturnFromPinch(frame: PinchFrame): boolean {
  return frame.scale <= PINCH_RETURN_SCALE
}

/** 把全屏图片限制在视口内：小于视口时居中可移动，大于视口时不允许拖出空白。 */
export function clampFullscreenFrame(source: ZoomRect, viewport: ZoomViewport, frame: FullscreenFrame): FullscreenFrame {
  const scale = clamp(frame.scale, 1, MAX_FULLSCREEN_ZOOM_SCALE)
  const scaledWidth = source.width * scale
  const scaledHeight = source.height * scale
  const centerX = source.left + source.width / 2 + frame.x
  const centerY = source.top + source.height / 2 + frame.y
  const minCenterX = scaledWidth <= viewport.width ? scaledWidth / 2 : viewport.width - scaledWidth / 2
  const maxCenterX = scaledWidth <= viewport.width ? viewport.width - scaledWidth / 2 : scaledWidth / 2
  const minCenterY = scaledHeight <= viewport.height ? scaledHeight / 2 : viewport.height - scaledHeight / 2
  const maxCenterY = scaledHeight <= viewport.height ? viewport.height - scaledHeight / 2 : scaledHeight / 2
  return {
    scale,
    x: clamp(centerX, minCenterX, maxCenterX) - (source.left + source.width / 2),
    y: clamp(centerY, minCenterY, maxCenterY) - (source.top + source.height / 2),
  }
}

/** 单指拖动全屏图片；不改变当前缩放，按位移平移并限制在视口边界。 */
export function panFullscreenFrame(
  source: ZoomRect,
  viewport: ZoomViewport,
  start: FullscreenFrame,
  dx: number,
  dy: number,
): FullscreenFrame {
  return clampFullscreenFrame(source, viewport, { scale: start.scale, x: start.x + dx, y: start.y + dy })
}

/**
 * 全屏内再次双指缩放：围绕起始双指中心缩放，并跟随双指中心移动。
 * 与进入全屏不同，这里不把图片强制拉回视口中心，松手后保留用户选择的缩放和位置。
 */
export function fullscreenPinchFrame(
  source: ZoomRect,
  viewport: ZoomViewport,
  startFrame: FullscreenFrame,
  start: PinchPoints,
  current: PinchPoints,
): FullscreenFrame {
  const ratio = current.distance / Math.max(1, start.distance)
  const scale = clamp(startFrame.scale * ratio, 1, MAX_FULLSCREEN_ZOOM_SCALE)
  const scaleRatio = scale / Math.max(1, startFrame.scale)
  const sourceCenterX = source.left + source.width / 2
  const sourceCenterY = source.top + source.height / 2
  const startCenterX = sourceCenterX + startFrame.x
  const startCenterY = sourceCenterY + startFrame.y
  const centerX = current.x + (startCenterX - start.x) * scaleRatio
  const centerY = current.y + (startCenterY - start.y) * scaleRatio
  return clampFullscreenFrame(source, viewport, { scale, x: centerX - sourceCenterX, y: centerY - sourceCenterY })
}

/** 鼠标滚轮围绕指针缩放全屏图片；调用方在比例接近原图时关闭查看器。 */
export function zoomFullscreenAt(
  source: ZoomRect,
  viewport: ZoomViewport,
  frame: FullscreenFrame,
  focalX: number,
  focalY: number,
  nextScale: number,
): FullscreenFrame {
  const scale = clamp(nextScale, 1, MAX_FULLSCREEN_ZOOM_SCALE)
  const scaleRatio = scale / Math.max(1, frame.scale)
  const sourceCenterX = source.left + source.width / 2
  const sourceCenterY = source.top + source.height / 2
  const centerX = focalX + (sourceCenterX + frame.x - focalX) * scaleRatio
  const centerY = focalY + (sourceCenterY + frame.y - focalY) * scaleRatio
  return clampFullscreenFrame(source, viewport, { scale, x: centerX - sourceCenterX, y: centerY - sourceCenterY })
}

