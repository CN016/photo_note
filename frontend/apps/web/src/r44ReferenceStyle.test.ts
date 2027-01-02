import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 计算 WCAG 相对亮度与对比度，确保新靛蓝主题在浅色、深色与主按钮上保持可读。 */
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

/**
 * 参考图一的 iOS 设计语言：淡紫灰画布、纯白大圆角卡片、靛蓝强调与悬浮胶囊底栏。
 */
describe('悬浮胶囊底栏与靛蓝主题', () => {
  const theme = source('./swiftui-theme.css')

  it('浅色与深色使用新的靛蓝强调，实心主按钮白字满足 4.5:1', () => {
    expect(theme).toContain('--accent: #4F5FF2;')
    expect(theme).toContain('--accent-hover: #4454E6;')
    expect(theme).toContain('--accent-pressed: #3948D6;')
    expect(theme).toContain('--accent-soft: #E8EAFF;')
    expect(theme).toContain('--button-bg: #4F5FF2;')
    expect(theme).toContain('--button-ink: #FFFFFF;')
    expect(theme).toContain('--accent: #8A94FF;')
    expect(theme).toContain('--accent-soft: rgb(91 108 255 / 22%);')
    expect(contrastRatio('#FFFFFF', '#4F5FF2')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#8A94FF', '#0E1019')).toBeGreaterThanOrEqual(4.5)
    expect(theme).not.toContain('--accent: #009AFF')
    expect(theme).not.toContain('--accent: #007AFF')
  })

  it('浅色使用淡紫灰画布与 #F3F4FB，深色使用深靛蓝画布', () => {
    expect(theme).toContain('--page: #F3F4FB;')
    expect(theme).toContain('--app-header-color: #F3F4FB;')
    expect(theme).toContain('--page: #0E1019;')
    expect(theme).toContain('--app-header-color: #0E1019;')
    expect(theme).toContain('--radius-control: 14px;')
    expect(theme).toContain('--radius-card: 26px;')
  })

  it('底栏为 64px 悬浮白色毛玻璃胶囊，左右 12px、底部 10px', () => {
    expect(theme).toContain('right: 12px !important;')
    expect(theme).toContain('bottom: calc(10px + env(safe-area-inset-bottom)) !important;')
    expect(theme).toContain('left: 12px !important;')
    expect(theme).toContain('width: auto !important;')
    expect(theme).toContain('height: 64px !important;')
    expect(theme).toContain('border-radius: 32px !important;')
    expect(theme).toContain('background: rgb(255 255 255 / 86%) !important;')
    expect(theme).toContain('-webkit-backdrop-filter: blur(22px) saturate(160%) !important;')
    expect(theme).toContain('backdrop-filter: blur(22px) saturate(160%) !important;')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav { height: 48px; gap: 0; }')
  })

  it('底栏保留图标并增加小标签，选中项使用淡紫胶囊与靛蓝图标', () => {
    const header = source('./components/AppHeader.vue')
    expect(header.match(/class="mobile-nav-label"/g)).toHaveLength(4)
    expect(header).toContain('<PictureFilled v-if="mobileActive(\'/inspirations\')" /><Picture v-else />')
    expect(header).toContain('<Notebook />')
    expect(header).toContain('<FolderOpened />')
    expect(header).toContain('<UserFilled v-if="mobileActive(\'/profile\')" /><User v-else />')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item > .mobile-nav-label')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item.active {')
    expect(theme).toContain('border-radius: 22px !important;')
    expect(theme).toContain('background: var(--accent-soft) !important;')
    expect(theme).toContain(":root[data-theme='dark'] body .mobile-navigation-bar")
  })

  it('旧工作台入口与旧主题蓝色不再回到外壳和主题', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).not.toContain('workbench')
    expect(header).not.toContain('.workbench-mobile-nav')
    expect(header).toContain('@media (prefers-reduced-transparency: reduce)')
    expect(header).toContain('.mobile-navigation-bar { display: none; }')
    expect(source('./theme.ts')).toContain('#4F5FF2')
    expect(source('./theme.ts')).not.toContain('#009AFF')
    expect(header).not.toContain('#009AFF')
    expect(header).not.toContain('#007AFF')
  })
})
