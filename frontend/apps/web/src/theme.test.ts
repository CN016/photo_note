import { describe, expect, it } from 'vitest'
import { LIGHT_PALETTES, normalizeLightPalette } from './theme'

const irisTokens = {
  page: '#ffffff',
  accent: '#009AFF',
  accentHover: '#008AE6',
  accentPressed: '#007ACC',
  accentInk: '#04131F',
  ink: '#111111',
  inkSoft: '#2c2c2e',
  muted: '#6e6e73',
  success: '#26734d',
  warning: '#9a6100',
  danger: '#c92a1f',
}

/** 计算 WCAG 相对亮度与对比度，防止视觉统一后遗漏白底蓝强调文字的可读性。 */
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

describe('白色背景与 #009AFF 强调浅色主题', () => {
  it('旧绿/青/金/蓝/天空蓝色盘统一收束为 iris', () => {
    expect(LIGHT_PALETTES).toEqual(['iris'])
    expect(normalizeLightPalette('iris')).toBe('iris')
    for (const stale of [null, 'sky', 'orange', 'green', 'aqua', 'blue', 'gold']) expect(normalizeLightPalette(stale)).toBe('iris')
  })

  it('正文、次级文字与状态文字满足普通文本对比度；亮蓝底上的文字改用深墨色保持 4.5:1', () => {
    for (const foreground of [irisTokens.ink, irisTokens.inkSoft, irisTokens.muted, irisTokens.success, irisTokens.warning, irisTokens.danger]) {
      expect(contrastRatio(foreground, irisTokens.page), foreground).toBeGreaterThanOrEqual(4.5)
    }
    // 用户指定的 #009AFF 在浅色页面上对比度低于 3:1，因此亮蓝实心区域一律使用深墨色前景。
    expect(contrastRatio(irisTokens.accentInk, irisTokens.accent), 'dark ink on theme blue').toBeGreaterThanOrEqual(4.5)
  })

  it('图标蓝固定为用户指定的 #009AFF；主按钮深墨字保持至少 4.5:1 的可读性', () => {
    expect(irisTokens.accent).toBe('#009AFF')
    expect(contrastRatio(irisTokens.accentInk, irisTokens.accent), 'primary button').toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(irisTokens.accentHover, irisTokens.accent), 'hover contrast').toBeGreaterThanOrEqual(1.1)
    expect(contrastRatio(irisTokens.accentPressed, irisTokens.accentHover), 'pressed contrast').toBeGreaterThanOrEqual(1.1)
  })
})
