import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * 用户要求所有界面图标上的蓝统一为 #007AFF。图标通过主题强调色、工作台强调色与
 * Element Plus 主色读取蓝色，因此锁定这些令牌以及少数硬编码回退值，避免个别页面残留旧蓝。
 */
describe('全站图标与交互强调蓝统一为 iOS 蓝 #007AFF', () => {
  it('浅色与深色主题的强调、按钮、焦点和图表主色均为 #007AFF', () => {
    const theme = source('./swiftui-theme.css')
    expect(theme.match(/--accent: #007AFF/g)).toHaveLength(2)
    expect(theme.match(/--accent-hover: #0068D9/g)).toHaveLength(1)
    expect(theme.match(/--button-bg: #007AFF/g)).toHaveLength(2)
    expect(theme.match(/--focus: #007AFF/g)).toHaveLength(2)
    expect(theme.match(/--chart-1: #007AFF/g)).toHaveLength(2)
    expect(theme).not.toContain('--accent: #5060d4')
    expect(theme).not.toContain('--accent: #b1b9ff')
    expect(theme).not.toContain('--button-bg: #5060d4')
    expect(theme).not.toContain('--focus: #5060d4')
    expect(theme).not.toContain('--focus: #b1b9ff')
  })

  it('工作台、账本、统计图和灵感详情沿用同一 iOS 蓝', () => {
    const styles = source('./style.css')
    expect(styles.match(/--wb-accent: #007AFF/g)).toHaveLength(2)
    expect(styles.match(/--wb-button: #007AFF/g)).toHaveLength(2)
    expect(styles).not.toContain('--wb-button: #5060d4')
    expect(source('./inspiration-detail.css')).toContain('--accent: #007AFF;')
    expect(source('./components/StatisticsChart.vue')).toContain("|| '#007AFF'")
    expect(source('./views/LedgerPage.vue')).toContain("accent: '#007AFF'")
  })

  it('蓝色图标继续读取主题强调色，业务源码不再残留旧强调蓝硬编码', () => {
    const header = source('./components/AppHeader.vue')
    const theme = source('./swiftui-theme.css')
    expect(header).toContain('var(--wb-accent)')
    expect(header).toContain('var(--focus)')
    expect(theme).toContain('body .mobile-navigation-bar:not(.workbench-mobile-nav) .mobile-nav-item.active')
    expect(theme).toContain('color: var(--accent) !important;')
    expect(theme).toContain('body .app-navigation .nav-item.active')
    for (const file of ['swiftui-theme.css', 'style.css', 'inspiration-detail.css', 'components/StatisticsChart.vue', 'views/LedgerPage.vue']) {
      expect(source(`./${file}`), file).not.toContain('#5060d4')
    }
  })

  it('默认态蓝色图标使用 #007AFF 的强调色，而不是悬停深蓝', () => {
    expect(source('./views/CollagePage.vue')).toMatch(/\.empty-icon \{[^}]*color:var\(--accent\)/)
    expect(source('./views/EditorPage.vue')).toMatch(/\.detail-tag-more \{[^}]*color: var\(--accent\)/)
    const styles = source('./style.css')
    for (const selector of ['.statistics-summary-icon', '.statistics-card-icon', '.statistics-rank']) {
      const line = styles.split('\n').find(item => item.startsWith(`${selector} `)) || ''
      expect(line, selector).toContain('color: var(--accent);')
    }
  })
})
