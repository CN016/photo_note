import { describe, expect, it } from 'vitest'
import {
  MAX_FULLSCREEN_ZOOM_SCALE, MAX_PINCH_ZOOM_SCALE, PINCH_RETURN_SCALE, clampFullscreenFrame, fullscreenPinchFrame,
  panFullscreenFrame, pinchReturnFrame, pinchTargetScale, pinchZoomFrame, pointDistance, shouldReturnFromPinch, zoomFullscreenAt,
} from './pinchZoom'

const source = { left: 20, top: 100, width: 360, height: 240 }
const viewport = { width: 390, height: 844 }

describe('灵感图双指全屏几何', () => {
  it('手势开始时保持原位，随后按双指距离直接放大', () => {
    const start = pinchZoomFrame(source, viewport, { distance: 100, x: 200, y: 220 }, { distance: 100, x: 200, y: 220 })
    const frame = pinchZoomFrame(source, viewport, { distance: 100, x: 200, y: 220 }, { distance: 160, x: 200, y: 220 })
    expect(start.x).toBeCloseTo(0)
    expect(start.y).toBeCloseTo(0)
    expect(frame.scale).toBeCloseTo(1.6)
    expect(frame.progress).toBeGreaterThan(0)
  })

  it('达到目标比例后把图片中心送到视口中心', () => {
    const target = pinchTargetScale(source, viewport)
    const frame = pinchZoomFrame(source, viewport, { distance: 100, x: 140, y: 180 }, { distance: 100 * target, x: 260, y: 420 })
    expect(frame.scale).toBeCloseTo(target)
    expect(frame.progress).toBeCloseTo(1)
    expect(frame.x + source.left + source.width / 2).toBeCloseTo(viewport.width / 2)
    expect(frame.y + source.top + source.height / 2).toBeCloseTo(viewport.height / 2)
  })

  it('缩放和异常输入均收敛到安全范围', () => {
    const tooSmall = pinchZoomFrame(source, viewport, { distance: 100, x: 200, y: 220 }, { distance: 20, x: 200, y: 220 })
    const tooLarge = pinchZoomFrame(source, viewport, { distance: 0.1, x: 200, y: 220 }, { distance: 1000, x: 200, y: 220 })
    expect(tooSmall.scale).toBe(1)
    expect(tooLarge.scale).toBe(MAX_PINCH_ZOOM_SCALE)
  })

  it('双指距离计算返回欧氏距离', () => {
    expect(pointDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
  })

  it('全屏后双指收拢连续缩小，接近原尺寸时返回详情', () => {
    const target = pinchTargetScale(source, viewport)
    const start = { distance: 240, x: viewport.width / 2, y: viewport.height / 2 }
    const partial = pinchReturnFrame(source, viewport, target, start, { ...start, distance: 220 })
    expect(partial.scale).toBeLessThan(target)
    expect(partial.scale).toBeGreaterThan(PINCH_RETURN_SCALE)
    expect(shouldReturnFromPinch(partial)).toBe(false)
    expect(partial.x + source.width / 2 + source.left).toBeCloseTo(viewport.width / 2)

    const returning = pinchReturnFrame(source, viewport, target, start, { ...start, distance: 80 })
    expect(returning.scale).toBeLessThanOrEqual(PINCH_RETURN_SCALE)
    expect(shouldReturnFromPinch(returning)).toBe(true)
  })

  it('全屏收拢比例不会低于详情原尺寸', () => {
    const frame = pinchReturnFrame(source, viewport, 2.4, { distance: 200, x: 195, y: 422 }, { distance: 1, x: 195, y: 422 })
    expect(frame.scale).toBe(1)
    expect(frame.progress).toBe(0)
  })

  it('全屏单指拖动按位移平移，并限制在视口边界', () => {
    const start = { scale: 2, x: 195 - (source.left + source.width / 2), y: 422 - (source.top + source.height / 2) }
    const moved = panFullscreenFrame(source, viewport, start, 30, -20)
    expect(moved.scale).toBe(2)
    expect(moved.x).toBeCloseTo(start.x + 30)
    expect(moved.y).toBeCloseTo(start.y - 20)
    const limited = panFullscreenFrame(source, viewport, start, 10000, 10000)
    expect(limited.x).toBeCloseTo(160)
    expect(limited.y).toBeCloseTo(384)
  })

  it('全屏再次双指缩放围绕手势中心，不强制回到视口中心', () => {
    const startFrame = { scale: 1.5, x: 0, y: 202 }
    const start = { distance: 100, x: 200, y: 422 }
    const zoomed = fullscreenPinchFrame(source, viewport, startFrame, start, { distance: 200, x: 200, y: 422 })
    expect(zoomed.scale).toBe(3)
    expect(zoomed.x).toBeCloseTo(0)
    expect(zoomed.y).toBeCloseTo(202)
    const panned = fullscreenPinchFrame(source, viewport, startFrame, start, { distance: 200, x: 230, y: 452 })
    expect(panned.x).toBeCloseTo(30)
    expect(panned.y).toBeCloseTo(232)
  })

  it('全屏缩放限制最大值，滚轮围绕指针缩放', () => {
    const start = { scale: 3, x: 0, y: 0 }
    const zoomed = fullscreenPinchFrame(source, viewport, start, { distance: 10, x: 200, y: 300 }, { distance: 1000, x: 200, y: 300 })
    expect(zoomed.scale).toBe(MAX_FULLSCREEN_ZOOM_SCALE)
    const wheel = zoomFullscreenAt(source, viewport, start, 200, 300, 6)
    expect(wheel.scale).toBe(6)
    expect(clampFullscreenFrame(source, viewport, { scale: 0.2, x: 0, y: 0 }).scale).toBe(1)
  })
})
