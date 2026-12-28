import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 计算 WCAG 相对亮度与对比度，确保参考图取色在浅色、深色与按钮上保持可读。 */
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
 * r44 图二（「拍序」双机图）规范：
 * - 图标蓝取左机选中图标与右机强调色的大面积稳定值 #5565DF；
 * - 底栏按用户图三参考改为贴底通栏纯图标栏：无文字、无圆角/投影/底部留白，选中项换强调蓝；
 * - 全站（含工作台、底栏、按钮、链接、选中态、图表主色、深色主题）不再使用旧 iOS 蓝 #007AFF。
 */
describe('r44 参考图二：底栏视觉与全站靛蓝', () => {
  const theme = source('./swiftui-theme.css')

  it('图标蓝取色 #5565DF，浅色与深色的文字/按钮/强调对比度满足要求', () => {
    expect(contrastRatio('#ffffff', '#5565DF'), 'primary button white on icon blue').toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#5565DF', '#ffffff'), 'icon blue on white').toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#5565DF', '#f3f2f8'), 'icon blue on page').toBeGreaterThanOrEqual(3)
    expect(contrastRatio('#8A96F2', '#0b0a12'), 'dark accent on dark page').toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#8A96F2', '#262630'), 'dark accent on capsule top').toBeGreaterThanOrEqual(3)
    expect(contrastRatio('#4858CC', '#5565DF'), 'light hover contrast').toBeGreaterThanOrEqual(1.1)
    expect(contrastRatio('#A1ACF7', '#8A96F2'), 'dark hover contrast').toBeGreaterThanOrEqual(1.1)
  })

  it('底栏为贴底通栏纯图标栏：无侧边距、无圆角/投影/模糊，56px 图标区', () => {
    expect(theme).toContain('bottom: 0 !important;')
    expect(theme).toContain('width: 100% !important;')
    expect(theme).toContain('padding: 0 0 env(safe-area-inset-bottom) !important;')
    expect(theme).toContain('border-radius: 0 !important;')
    expect(theme).toContain('background: var(--surface) !important;')
    expect(theme).toContain('box-shadow: none !important;')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav { height: 56px; gap: 0; }')
    expect(theme).not.toContain('bottom: calc(10px + env(safe-area-inset-bottom)) !important;')
    expect(theme).not.toContain('border-radius: 32px !important;')
    const barBlock = theme.slice(theme.indexOf('body .mobile-navigation-bar {'), theme.indexOf('body .mobile-navigation-bar .mobile-nav {'))
    expect(barBlock).not.toContain('box-shadow: var(--glass-shadow-raised)')
  })

  it('底栏不显示文字标签，未选中用中性灰图标，选中项只换强调蓝且不保留底块', () => {
    const itemBlock = theme.slice(theme.indexOf('body .mobile-navigation-bar .mobile-nav-item {'), theme.indexOf('body .mobile-navigation-bar .mobile-nav-item:hover'))
    expect(itemBlock).toContain('min-height: 56px;')
    expect(itemBlock).toContain('font-size: 0;')
    expect(itemBlock).toContain('color: var(--muted) !important;')
    expect(itemBlock).toContain('background: transparent !important;')
    expect(itemBlock).not.toContain('font-size: 11px;')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item:hover { color: var(--accent) !important; }')
    const activeBlock = theme.slice(theme.indexOf('body .mobile-navigation-bar .mobile-nav-item.active {'), theme.indexOf('body .mobile-navigation-bar .mobile-nav-item.active {') + 320)
    expect(activeBlock).toContain('border-radius: 0 !important;')
    expect(activeBlock).toContain('background: transparent !important;')
    expect(activeBlock).toContain('color: var(--accent) !important;')
    expect(activeBlock).not.toContain('var(--accent-soft)')
    // 强调蓝在浅色/深色主题下仍分别为 #5565DF / #8A96F2，选中态只依赖该颜色和实心图标。
    expect(theme).toMatch(/:root\[data-theme='light'\][\s\S]*?--accent-soft: #E9EBFD;/)
    expect(theme).toMatch(/:root\[data-theme='dark'\][\s\S]*?--accent-soft: rgb\(85 101 223 \/ 24%\);/)
  })

  it('旧工作台页已移除，底栏不再有工作台专用类；减少透明度回退仍保留', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).not.toContain('workbench')
    expect(header).not.toContain('.workbench-mobile-nav')
    expect(header).toContain('@media (prefers-reduced-transparency: reduce)')
    expect(header).toContain('.mobile-navigation-bar { background: var(--surface) !important;')
    expect(header).toContain('.mobile-navigation-bar { display: none; }')
  })

  it('底栏继续使用 Element Plus 图标并保持四项入口，用图标替代可见文字', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).toContain('<PictureFilled v-if="mobileActive(\'/inspirations\')" /><Picture v-else />')
    expect(header).toContain('<Notebook />')
    expect(header).toContain('<FolderOpened />')
    expect(header).toContain('<UserFilled v-if="mobileActive(\'/profile\')" /><User v-else />')
    expect(header.match(/class="mobile-nav-item"/g)).toHaveLength(4)
    const navStart = header.indexOf('class="mobile-navigation-bar"')
    const navEnd = header.indexOf('</nav>', navStart)
    const mobileNav = header.slice(navStart, navEnd)
    expect(mobileNav).not.toContain('<svg')
    expect(mobileNav).not.toContain('<small')
  })

  it('参考图取色来源与旧蓝清理写入主题说明，防止后续改回 iOS 蓝', () => {
    expect(theme).toContain('参考图二图标蓝 #5565DF')
    expect(theme).toContain('深色沿用同一靛蓝色相并提亮为 #8A96F2')
    expect(theme).not.toContain('#007AFF')
    expect(source('./theme.ts')).toContain('#5565DF')
    expect(source('./theme.ts')).not.toContain('#007AFF')
    const header = source('./components/AppHeader.vue')
    expect(header).not.toContain('#007AFF')
    expect(header).not.toContain('#0068D9')
    expect(header).not.toContain('#1A8CFF')
  })
})
