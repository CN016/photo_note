import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * 参考图一的 iOS 设计语言：浅色强调为靛蓝 #4F5FF2，深色为更亮的 #8A94FF。
 * 图标通过主题强调色、工作台强调色与 Element Plus 主色读取靛蓝，因此锁定这些令牌以及
 * 少数硬编码回退值，避免个别页面残留旧的 #009AFF 或 #007AFF。
 */
describe('全站图标与交互强调统一为淡紫灰靛蓝主题', () => {
  it('浅色 #4F5FF2 与深色 #8A94FF 强调同步到按钮、焦点与图表主色', () => {
    const theme = source('./swiftui-theme.css')
    expect(theme.match(/--accent: #4F5FF2/g)).toHaveLength(1)
    expect(theme.match(/--accent: #8A94FF/g)).toHaveLength(1)
    expect(theme.match(/--accent-hover: #4454E6/g)).toHaveLength(1)
    expect(theme.match(/--accent-hover: #A0A8FF/g)).toHaveLength(1)
    expect(theme.match(/--button-bg: #4F5FF2/g)).toHaveLength(2)
    expect(theme.match(/--focus: #4F5FF2/g)).toHaveLength(1)
    expect(theme.match(/--focus: #8A94FF/g)).toHaveLength(1)
    expect(theme.match(/--chart-1: #4F5FF2/g)).toHaveLength(1)
    expect(theme.match(/--chart-1: #8A94FF/g)).toHaveLength(1)
    expect(theme).not.toContain('--accent: #009AFF')
    expect(theme).not.toContain('#007AFF')
    expect(theme).not.toContain('#5060d4')
    expect(theme).not.toContain('--button-bg: #009AFF')
    expect(theme).not.toContain('--focus: #009AFF')
  })

  it('工作台、账本、统计图、灵感详情与策划选择器沿用同一套靛蓝', () => {
    const styles = source('./style.css')
    expect(styles.match(/--wb-accent: #4F5FF2/g)).toHaveLength(1)
    expect(styles.match(/--wb-accent: #8A94FF/g)).toHaveLength(1)
    expect(styles.match(/--wb-button: #4F5FF2/g)).toHaveLength(2)
    expect(styles.match(/--wb-button-hover: #4454E6/g)).toHaveLength(2)
    expect(styles).not.toContain('--wb-button: #007AFF')
    expect(source('./inspiration-detail.css')).toContain('--accent: #8A94FF;')
    expect(source('./components/StatisticsChart.vue')).toContain("|| '#4F5FF2'")
    expect(source('./views/LedgerPage.vue')).toContain("accent: '#4F5FF2'")
    expect(source('./projects/views/ProjectInspirationPicker.vue')).toContain('color: var(--accent);')
  })

  it('靛蓝图标继续读取主题强调色，业务源码不再残留旧蓝硬编码', () => {
    const header = source('./components/AppHeader.vue')
    const theme = source('./swiftui-theme.css')
    expect(header).toContain('var(--focus)')
    expect(header).not.toContain('#007AFF')
    expect(theme).toContain('body .mobile-navigation-bar .mobile-nav-item.active')
    expect(theme).toContain('color: var(--accent) !important;')
    expect(theme).toContain('body .app-navigation .nav-item.active')
    for (const file of [
      'swiftui-theme.css',
      'style.css',
      'inspiration-detail.css',
      'components/StatisticsChart.vue',
      'views/LedgerPage.vue',
      'projects/views/ProjectInspirationPicker.vue',
      'components/AppHeader.vue',
      'theme.ts',
    ]) {
      expect(source(`./${file}`), file).not.toContain('#007AFF')
      expect(source(`./${file}`), file).not.toContain('#009AFF')
    }
  })

  it('默认态靛蓝图标使用主题强调色，而不是悬停深色', () => {
    expect(source('./views/CollagePage.vue')).toMatch(/\.empty-icon \{[^}]*color:var\(--accent\)/)
    expect(source('./views/EditorPage.vue')).toMatch(/\.detail-tag-more \{[^}]*color: var\(--accent\)/)
    const styles = source('./style.css')
    for (const selector of ['.statistics-summary-icon', '.statistics-card-icon', '.statistics-rank']) {
      const line = styles.split('\n').find(item => item.startsWith(`${selector} `)) || ''
      expect(line, selector).toContain('color: var(--accent);')
    }
  })
})
