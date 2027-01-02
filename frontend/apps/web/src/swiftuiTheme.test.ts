import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('全站 SwiftUI / 淡紫灰画布与靛蓝主题层', () => {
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

  it('覆盖全部浅色色盘、暗色主题、系统字体、淡紫灰画布与靛蓝强调令牌', () => {
    const theme = source('src/swiftui-theme.css')
    for (const token of [
      "data-theme='light'",
      'data-palette',
      "data-theme='dark'",
      '--font-ui: -apple-system, BlinkMacSystemFont',
      '--font-editorial:',
      '--iris: #4F5FF2',
      '--page: #F3F4FB',
      '--page: #0E1019',
      '--app-header-color: #F3F4FB',
      '--app-header-color: #0E1019',
      '--accent: #4F5FF2',
      '--accent: #8A94FF',
      '--accent-hover: #4454E6',
      '--accent-pressed: #3948D6',
      '--accent-soft: #E8EAFF',
      '--accent-ink: #FFFFFF',
      '--button-bg: #4F5FF2',
      '--button-ink: #FFFFFF',
      '--focus: #4F5FF2',
      '--on-accent: #ffffff',
      '--radius-control: 14px',
      '--radius-card: 26px',
      '--chart-1: #4F5FF2',
      '--accent-hover: #A0A8FF',
      '--accent-pressed: #6F7CF5',
      '--accent-soft: rgb(91 108 255 / 22%)',
      '--button-bg-hover: #4454E6',
      '--button-bg-pressed: #3948D6',
      '--focus: #8A94FF',
      '--chart-1: #8A94FF',
      '--el-radio-button-checked-text-color: var(--accent-ink)',
      '--glass-bg: #FFFFFF',
    ]) expect(theme).toContain(token)
    for (const stale of [
      '--accent: #009AFF',
      '--accent: #007AFF',
      '--accent: #5565DF',
      '--accent: #8A96F2',
      '--button-bg: #009AFF',
      '--button-bg: #5565DF',
      '--button-bg: #007AFF',
      '--focus: #009AFF',
      '--focus: #5565DF',
      '--focus: #007AFF',
      '--chart-1: #009AFF',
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
    expect(theme).toContain('border-radius: 32px !important;')
    expect(theme).toContain('bottom: calc(10px + env(safe-area-inset-bottom)) !important;')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav { height: 48px; gap: 0; }')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item > .mobile-nav-label')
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
