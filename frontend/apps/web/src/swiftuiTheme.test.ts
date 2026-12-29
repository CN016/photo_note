import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('全站 SwiftUI / 参考图二靛蓝主题层', () => {
  it('在玻璃、详情和 refined-ui 之后加载', () => {
    const main = source('src/main.ts')
    const glass = main.indexOf("import './glass.css'")
    const detail = main.indexOf("import './inspiration-detail.css'")
    const refined = main.indexOf("import './refined-ui.css'")
    const swiftui = main.indexOf("import './swiftui-theme.css'")
    expect(glass).toBeGreaterThanOrEqual(0)
    expect(detail).toBeGreaterThan(glass)
    expect(refined).toBeGreaterThan(detail)
    expect(swiftui).toBeGreaterThan(refined)
  })

  it('覆盖全部浅色色盘、暗色主题、系统字体、淡紫背景与参考图二靛蓝强调令牌', () => {
    const theme = source('src/swiftui-theme.css')
    for (const token of [
      "data-theme='light'",
      'data-palette',
      "data-theme='dark'",
      '--font-ui: -apple-system, BlinkMacSystemFont',
      '--font-editorial:',
      '--iris: #8e9bee',
      '--page: #f3f2f8',
      '--app-header-color: #f3f7fe',
      '--app-header-color: #0f1217',
      '--accent: #5565DF',
      '--accent-hover: #4858CC',
      '--accent-pressed: #3D4BB8',
      '--accent-soft: #E9EBFD',
      '--button-bg: #5565DF',
      '--focus: #5565DF',
      '--on-accent: #ffffff',
      '--radius-card: 22px',
      '--chart-1: #5565DF',
      '--accent: #8A96F2',
      '--accent-hover: #A1ACF7',
      '--accent-soft: rgb(85 101 223 / 24%)',
      '--button-bg-hover: #6472E6',
      '--focus: #8A96F2',
      '--chart-1: #8A96F2',
      '--glass-bg: linear-gradient(180deg, rgb(255 255 255 / 97%)',
    ]) expect(theme).toContain(token)
    expect(theme).not.toContain('--accent: #007AFF')
    expect(theme).not.toContain('--button-bg: #007AFF')
    expect(theme).not.toContain('--focus: #007AFF')
    expect(theme).not.toContain('--chart-1: #007AFF')
    expect(theme).not.toContain('--accent: #5060d4')
    expect(theme).not.toContain('--accent: #b1b9ff')
    expect(theme).not.toContain('--button-bg: #5060d4')
    expect(theme).not.toContain('--chart-1: #5060d4')
    expect(theme).not.toContain('--chart-1: #b1b9ff')
  })

  it('共享界面组件使用同一套圆角、玻璃、侧栏和移动底栏规则', () => {
    const theme = source('src/swiftui-theme.css')
    expect(theme).toContain('body .primary-button')
    expect(theme).toContain('body .mobile-navigation-bar')
    expect(theme).toContain('border-radius: 0 !important;')
    expect(theme).toContain('bottom: 0 !important;')
    expect(theme).toContain('body .app-navigation .nav-item.active')
    expect(theme).toContain('.el-input__wrapper')
    expect(theme).toContain('body .auth-art')
    expect(theme).toContain('body.image-detail-route')
    expect(theme).toContain('body .image-watermark')
    expect(theme).toContain('body .schedule-share-card')
  })

  it('统计图读取全站主题的淡紫蓝色板而不是旧的绿/米色硬编码', () => {
    const chart = source('src/components/StatisticsChart.vue')
    expect(chart).toContain('--chart-${index + 1}')
    expect(chart).not.toContain('#7fa995')
    expect(chart).not.toContain('#b79b82')
  })

  it('旧浅色色盘切换已从外壳和账户设置移除', () => {
    const header = source('src/components/AppHeader.vue')
    const profile = source('src/views/ProfilePage.vue')
    expect(header).not.toContain('PaletteSwitcher')
    expect(profile).not.toContain('PaletteSwitcher')
  })
})
