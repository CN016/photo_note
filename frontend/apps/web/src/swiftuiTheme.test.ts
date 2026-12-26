import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('全站 Apple SwiftUI / 天空蓝主题层', () => {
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

  it('覆盖全部浅色色盘、暗色主题、系统字体和天空蓝令牌', () => {
    const theme = source('src/swiftui-theme.css')
    for (const token of [
      "data-theme='light'",
      'data-palette',
      "data-theme='dark'",
      '--font-ui: -apple-system, BlinkMacSystemFont',
      '--sky: #9dc5e7',
      '--page: #f2f2f7',
      '--button-bg: #3f79a7',
      '--radius-card: 20px',
      '--chart-1: #3f79a7',
    ]) expect(theme).toContain(token)
  })

  it('共享界面组件使用同一套圆角、玻璃、侧栏和移动底栏规则', () => {
    const theme = source('src/swiftui-theme.css')
    expect(theme).toContain('body .primary-button')
    expect(theme).toContain('body .mobile-navigation-bar')
    expect(theme).toContain('body .app-navigation .nav-item.active')
    expect(theme).toContain('.el-input__wrapper')
    expect(theme).toContain('body .auth-art')
    expect(theme).toContain('body.image-detail-route')
    expect(theme).toContain('body .image-watermark')
    expect(theme).toContain('body .schedule-share-card')
  })

  it('统计图读取全站主题的天空蓝色板而不是旧的绿/米色硬编码', () => {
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
