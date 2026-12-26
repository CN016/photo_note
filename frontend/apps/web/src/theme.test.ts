import { describe, expect, it } from 'vitest'
import { LIGHT_PALETTES, normalizeLightPalette } from './theme'

const skyTokens = {
  page: '#f2f2f7',
  accent: '#36709c',
  accentHover: '#2f648f',
  ink: '#1c1c1e',
  inkSoft: '#3a3a3c',
  muted: '#6e6e73',
  onAccent: '#ffffff',
  success: '#26734d',
  warning: '#9a6100',
  danger: '#c92a1f',
}

/** 计算 WCAG 相对亮度与对比度，防止视觉统一后遗漏天空蓝文字的可读性。 */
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

describe('全站天空蓝浅色主题', () => {
  it('旧绿/青/金/蓝色盘统一收束为 sky', () => {
    expect(LIGHT_PALETTES).toEqual(['sky'])
    expect(normalizeLightPalette('sky')).toBe('sky')
    for (const stale of [null, 'orange', 'green', 'aqua', 'blue', 'gold']) expect(normalizeLightPalette(stale)).toBe('sky')
  })

  it('正文、次级文字、天空蓝强调与状态文字满足普通文本对比度', () => {
    for (const foreground of [skyTokens.ink, skyTokens.inkSoft, skyTokens.muted, skyTokens.accent, skyTokens.accentHover, skyTokens.success, skyTokens.warning, skyTokens.danger]) {
      expect(contrastRatio(foreground, skyTokens.page), foreground).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrastRatio(skyTokens.onAccent, skyTokens.accent), 'primary button').toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(skyTokens.onAccent, '#3f79a7'), 'homepage primary button').toBeGreaterThanOrEqual(4.5)
  })
})
