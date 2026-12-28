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
 * - 底栏参考左机：白色悬浮胶囊 + 选中项淡紫蓝圆角底块 + 蓝色图标/文字 + 墨色未选中项；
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

  it('底栏为白色悬浮胶囊：距底边 10px + 安全区、32px 圆角、5px 内边距、52px 导航高度', () => {
    expect(theme).toContain('bottom: calc(10px + env(safe-area-inset-bottom)) !important;')
    expect(theme).toContain('width: min(calc(100% - 32px), 430px) !important;')
    expect(theme).toContain('border-radius: 32px !important;')
    expect(theme).toContain('padding: 5px !important;')
    expect(theme).toContain('background: var(--glass-bg-strong) !important;')
    expect(theme).toContain('box-shadow: var(--glass-shadow-raised) !important;')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav { height: 52px; gap: 2px; }')
    // 所有页面（包括工作台）共用同一胶囊，不再有“仅非工作台底栏”的选择器分支。
    expect(theme).not.toContain(':not(.workbench-mobile-nav)')
  })

  it('未选中项使用墨色图标与文字，选中项使用强调蓝图标/文字与淡紫蓝圆角底块', () => {
    const itemBlock = theme.slice(theme.indexOf('body .mobile-navigation-bar .mobile-nav-item {'), theme.indexOf('body .mobile-navigation-bar .mobile-nav-item:hover'))
    expect(itemBlock).toContain('min-height: 50px;')
    expect(itemBlock).toContain('gap: 3px;')
    expect(itemBlock).toContain('border-radius: 20px !important;')
    expect(itemBlock).toContain('color: var(--ink) !important;')
    expect(itemBlock).toContain('font-size: 11px;')
    expect(itemBlock).toContain('font-weight: 500;')
    expect(itemBlock).not.toContain('color: var(--muted)')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item:hover { color: var(--accent) !important; }')
    const activeBlock = theme.slice(theme.indexOf('body .mobile-navigation-bar .mobile-nav-item.active {'), theme.indexOf('body .mobile-navigation-bar .mobile-nav-item.active {') + 320)
    expect(activeBlock).toContain('border-radius: 20px !important;')
    expect(activeBlock).toContain('background: var(--accent-soft) !important;')
    expect(activeBlock).toContain('color: var(--accent) !important;')
    expect(activeBlock).toContain('font-weight: 600;')
    expect(activeBlock).not.toContain('var(--accent-hover)')
    // 浅色选中底块 #E9EBFD 与文字/图标强调蓝 #5565DF 对应深色 rgba(85 101 223 / 24%)。
    expect(theme).toMatch(/:root\[data-theme='light'\][\s\S]*?--accent-soft: #E9EBFD;/)
    expect(theme).toMatch(/:root\[data-theme='dark'\][\s\S]*?--accent-soft: rgb\(85 101 223 \/ 24%\);/)
  })

  it('工作台底栏不再单独覆盖颜色/底块，与其他页面共用参考图二底栏；保留悬浮类名与无障碍回退', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).toContain("'workbench-mobile-nav': route.name === 'workbench'")
    expect(header).not.toContain('.workbench-mobile-nav .mobile-nav-item')
    expect(header).not.toContain('--wb-nav-muted')
    expect(header).not.toContain('--wb-nav-edge')
    expect(header).not.toContain('--wb-nav-shadow')
    expect(header).toContain('@media (prefers-reduced-transparency: reduce)')
    expect(header).toContain('.mobile-navigation-bar { background: var(--surface) !important;')
    expect(header).toContain('.mobile-navigation-bar { display: none; }')
  })

  it('底栏继续使用 Element Plus 图标并保持四项入口，不改写为手绘 SVG', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).toContain('<Picture />')
    expect(header).toContain('<Files />')
    expect(header).toContain('<FolderOpened />')
    expect(header).toContain('<User />')
    expect(header.match(/class="mobile-nav-item"/g)).toHaveLength(4)
    const navStart = header.indexOf('class="mobile-navigation-bar"')
    const navEnd = header.indexOf('</nav>', navStart)
    expect(header.slice(navStart, navEnd)).not.toContain('<svg')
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
