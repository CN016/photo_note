import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * 用户要求：图标与全站强调蓝统一为用户指定的 #009AFF。
 * 图标通过主题强调色、工作台强调色与 Element Plus 主色读取蓝色，因此锁定这些令牌以及
 * 少数硬编码回退值，避免个别页面残留旧 iOS 蓝 #007AFF、旧靛蓝 #5565DF/#8A96F2 或 #5060d4。
 * 深色模式沿用同一 #009AFF；亮蓝底上的主按钮文字使用深墨色 #04131F 保证可读性。
 */
describe('全站图标与交互强调蓝统一为用户指定 #009AFF', () => {
  it('浅色与深色强调均为 #009AFF，按钮、焦点与图表主色同步', () => {
    const theme = source('./swiftui-theme.css')
    expect(theme.match(/--accent: #009AFF/g)).toHaveLength(2)
    expect(theme.match(/--accent-hover: #008AE6/g)).toHaveLength(1)
    expect(theme.match(/--accent-hover: #33ADFF/g)).toHaveLength(1)
    expect(theme.match(/--button-bg: #009AFF/g)).toHaveLength(2)
    expect(theme.match(/--focus: #009AFF/g)).toHaveLength(2)
    expect(theme.match(/--chart-1: #009AFF/g)).toHaveLength(2)
    expect(theme).not.toContain('#007AFF')
    expect(theme).not.toContain('#5565DF')
    expect(theme).not.toContain('#8A96F2')
    expect(theme).not.toContain('#5060d4')
    // #b1b9ff 仍是深色主题的装饰性 iris 光场色，只禁止它重新成为强调色。
    expect(theme).not.toContain('--accent: #b1b9ff')
  })

  it('工作台、账本、统计图、灵感详情与策划选择器沿用同一套 #009AFF', () => {
    const styles = source('./style.css')
    expect(styles.match(/--wb-accent: #009AFF/g)).toHaveLength(2)
    expect(styles.match(/--wb-button: #009AFF/g)).toHaveLength(2)
    expect(styles.match(/--wb-button-hover: #008AE6/g)).toHaveLength(1)
    expect(styles.match(/--wb-button-hover: #33ADFF/g)).toHaveLength(1)
    expect(styles).not.toContain('--wb-button: #007AFF')
    expect(styles).not.toContain('--wb-button: #5565DF')
    expect(source('./inspiration-detail.css')).toContain('--accent: #009AFF;')
    expect(source('./components/StatisticsChart.vue')).toContain("|| '#009AFF'")
    expect(source('./views/LedgerPage.vue')).toContain("accent: '#009AFF'")
    expect(source('./projects/views/ProjectInspirationPicker.vue')).toContain('color: #009AFF;')
  })

  it('蓝色图标继续读取主题强调色，业务源码不再残留旧蓝硬编码', () => {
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
      expect(source(`./${file}`), file).not.toContain('#5565DF')
      expect(source(`./${file}`), file).not.toContain('#8A96F2')
    }
  })

  it('默认态蓝色图标使用 #009AFF 的强调色，而不是悬停深蓝', () => {
    expect(source('./views/CollagePage.vue')).toMatch(/\.empty-icon \{[^}]*color:var\(--accent\)/)
    expect(source('./views/EditorPage.vue')).toMatch(/\.detail-tag-more \{[^}]*color: var\(--accent\)/)
    const styles = source('./style.css')
    for (const selector of ['.statistics-summary-icon', '.statistics-card-icon', '.statistics-rank']) {
      const line = styles.split('\n').find(item => item.startsWith(`${selector} `)) || ''
      expect(line, selector).toContain('color: var(--accent);')
    }
  })
})
