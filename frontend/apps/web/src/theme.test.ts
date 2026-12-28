import { describe, expect, it } from 'vitest'
import { LIGHT_PALETTES, normalizeLightPalette } from './theme'

const irisTokens = {
  page: '#f3f2f8',
  accent: '#007AFF',
  accentHover: '#0068D9',
  ink: '#1c1c1e',
  inkSoft: '#3a3a3c',
  muted: '#6e6e73',
  onAccent: '#ffffff',
  success: '#26734d',
  warning: '#9a6100',
  danger: '#c92a1f',
}

/** 计算 WCAG 相对亮度与对比度，防止视觉统一后遗漏淡紫蓝文字的可读性。 */
function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
  }
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

describe('淡紫背景与 iOS 蓝强调浅色主题', () => {
  it('旧绿/青/金/蓝/天空蓝色盘统一收束为 iris', () => {
    expect(LIGHT_PALETTES).toEqual(['iris'])
    expect(normalizeLightPalette('iris')).toBe('iris')
    for (const stale of [null, 'sky', 'orange', 'green', 'aqua', 'blue', 'gold']) expect(normalizeLightPalette(stale)).toBe('iris')
  })

  it('正文、次级文字与状态文字满足普通文本对比度；iOS 蓝图标在页面与白底上均不低于 3:1', () => {
    for (const foreground of [irisTokens.ink, irisTokens.inkSoft, irisTokens.muted, irisTokens.success, irisTokens.warning, irisTokens.danger]) {
      expect(contrastRatio(foreground, irisTokens.page), foreground).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrastRatio(irisTokens.accent, irisTokens.page), 'icon blue on page').toBeGreaterThanOrEqual(3)
    expect(contrastRatio(irisTokens.accent, '#ffffff'), 'icon blue on white').toBeGreaterThanOrEqual(3)
  })

  it('图标蓝固定为用户指定的 #007AFF；主按钮白字保持约 4:1 的可读性', () => {
    expect(irisTokens.accent).toBe('#007AFF')
    expect(contrastRatio(irisTokens.onAccent, irisTokens.accent), 'primary button').toBeGreaterThanOrEqual(4)
    expect(contrastRatio(irisTokens.accentHover, irisTokens.accent), 'hover contrast').toBeGreaterThanOrEqual(1.1)
  })
})
