import { describe, expect, it } from 'vitest'
import { THUMBNAIL_SOURCE_MAX_DIMENSION, thumbnailNeedsOriginalResolution } from './thumbnailResolution'

describe('图库缩略图清晰度判定', () => {
  it('默认缩略图最长边为 384px', () => {
    expect(THUMBNAIL_SOURCE_MAX_DIMENSION).toBe(384)
  })

  it('五列手机缩略图仍可覆盖 2:3 竖图显示框时继续使用缩略图', () => {
    // 430px 宽、3x 设备像素比下五列约 78×117 CSS px。
    expect(thumbnailNeedsOriginalResolution(78, 117, 3, 256, 384)).toBe(false)
  })

  it('显示框超过缩略图最长边时必须换用原图', () => {
    // 两列时约 200×300 CSS px，3x 后 600×900 已远超 384px。
    expect(thumbnailNeedsOriginalResolution(200, 300, 3)).toBe(true)
    expect(thumbnailNeedsOriginalResolution(128, 192, 3, 256, 384)).toBe(true)
  })

  it('横图缩略图裁进竖框产生覆盖放大时同样换用原图', () => {
    // 384×256 的横图缩略图覆盖 234×351 设备像素的竖框会被放大 1.37 倍。
    expect(thumbnailNeedsOriginalResolution(78, 117, 3, 384, 256)).toBe(true)
    expect(thumbnailNeedsOriginalResolution(78, 117, 3)).toBe(false)
  })

  it('设备像素比缺失或非法时按 1 计算，零尺寸显示框不触发下载', () => {
    expect(thumbnailNeedsOriginalResolution(300, 450, 0, 384, 384)).toBe(true)
    expect(thumbnailNeedsOriginalResolution(150, 225, Number.NaN, 384, 384)).toBe(false)
    expect(thumbnailNeedsOriginalResolution(0, 0, 3, 384, 384)).toBe(false)
  })
})
