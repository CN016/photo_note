import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('全站 SwiftUI / #009AFF 主题层', () => {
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

  it('覆盖全部浅色色盘、暗色主题、系统字体、白色背景与 #009AFF 强调令牌', () => {
    const theme = source('src/swiftui-theme.css')
    for (const token of [
      "data-theme='light'",
      'data-palette',
      "data-theme='dark'",
      '--font-ui: -apple-system, BlinkMacSystemFont',
      '--font-editorial:',
      '--iris: #009AFF',
      '--page: #ffffff',
      '--page: #000000',
      '--app-header-color: #ffffff',
      '--app-header-color: #000000',
      '--accent: #009AFF',
      '--accent-hover: #008AE6',
      '--accent-pressed: #007ACC',
      '--accent-soft: #E6F5FF',
      '--accent-ink: #04131F',
      '--button-bg: #009AFF',
      '--button-ink: #04131F',
      '--focus: #009AFF',
      '--on-accent: #ffffff',
      '--radius-control: 12px',
      '--radius-card: 22px',
      '--chart-1: #009AFF',
      '--accent-hover: #33ADFF',
      '--accent-pressed: #008AE6',
      '--accent-soft: rgb(0 154 255 / 24%)',
      '--button-bg-hover: #33ADFF',
      '--button-bg-pressed: #008AE6',
      '--focus: #009AFF',
      '--chart-1: #009AFF',
      '--el-radio-button-checked-text-color: var(--accent-ink)',
      '--glass-bg: #ffffff',
    ]) expect(theme).toContain(token)
    for (const stale of [
      '--accent: #007AFF',
      '--accent: #5565DF',
      '--accent: #8A96F2',
      '--accent: #5060d4',
      '--accent: #b1b9ff',
      '--button-bg: #5565DF',
      '--button-bg: #007AFF',
      '--focus: #5565DF',
      '--focus: #007AFF',
      '--chart-1: #5565DF',
      '--chart-1: #007AFF',
    ]) expect(theme).not.toContain(stale)
    expect(theme).not.toContain('--page: #f3f2f8')
    expect(theme).not.toContain('--iris: #8e9bee')
  })

  it('共享界面组件使用同一套圆角、白底控件、侧栏和移动底栏规则', () => {
    const theme = source('src/swiftui-theme.css')
    expect(theme).toContain('body .primary-button')
    expect(theme).toContain('body .el-button .el-icon { font-size: 15px; color: var(--accent); }')
    expect(theme).toContain('min-height: 36px !important;')
    expect(theme).toContain('body .icon-button,')
    expect(theme).toContain('width: 36px; height: 36px; min-width: 36px; min-height: 36px;')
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

  it('统计图读取全站主题的蓝色板而不是旧的绿/米色硬编码', () => {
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
