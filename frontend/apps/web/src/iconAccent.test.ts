import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * 用户 r44 要求：图标与全站强调蓝统一为参考图二图标里的蓝（取色 #5565DF）。
 * 图标通过主题强调色、工作台强调色与 Element Plus 主色读取蓝色，因此锁定这些令牌以及
 * 少数硬编码回退值，避免个别页面残留旧 iOS 蓝 #007AFF 或旧靛蓝 #5060d4。
 * 深色模式沿用同一靛蓝色相并提亮为 #8A96F2，主按钮在两种主题下都使用 #5565DF + 白字。
 */
describe('全站图标与交互强调蓝统一为参考图二图标蓝 #5565DF', () => {
  it('浅色强调为 #5565DF、深色提亮为 #8A96F2，按钮、焦点与图表主色同步', () => {
    const theme = source('./swiftui-theme.css')
    expect(theme.match(/--accent: #5565DF/g)).toHaveLength(1)
    expect(theme.match(/--accent: #8A96F2/g)).toHaveLength(1)
    expect(theme.match(/--accent-hover: #4858CC/g)).toHaveLength(1)
    expect(theme.match(/--accent-hover: #A1ACF7/g)).toHaveLength(1)
    expect(theme.match(/--button-bg: #5565DF/g)).toHaveLength(2)
    expect(theme.match(/--focus: #5565DF/g)).toHaveLength(1)
    expect(theme.match(/--focus: #8A96F2/g)).toHaveLength(1)
    expect(theme.match(/--chart-1: #5565DF/g)).toHaveLength(1)
    expect(theme.match(/--chart-1: #8A96F2/g)).toHaveLength(1)
    expect(theme).not.toContain('#007AFF')
    expect(theme).not.toContain('#5060d4')
    // #b1b9ff 仍是深色主题的装饰性 iris 光场色，只禁止它重新成为强调色。
    expect(theme).not.toContain('--accent: #b1b9ff')
  })

  it('工作台、账本、统计图、灵感详情与策划选择器沿用同一套靛蓝', () => {
    const styles = source('./style.css')
    expect(styles.match(/--wb-accent: #5565DF/g)).toHaveLength(1)
    expect(styles.match(/--wb-accent: #8A96F2/g)).toHaveLength(1)
    expect(styles.match(/--wb-button: #5565DF/g)).toHaveLength(2)
    expect(styles.match(/--wb-button-hover: #4858CC/g)).toHaveLength(1)
    expect(styles.match(/--wb-button-hover: #6472E6/g)).toHaveLength(1)
    expect(styles).not.toContain('--wb-button: #007AFF')
    expect(source('./inspiration-detail.css')).toContain('--accent: #8A96F2;')
    expect(source('./components/StatisticsChart.vue')).toContain("|| '#5565DF'")
    expect(source('./views/LedgerPage.vue')).toContain("accent: '#5565DF'")
    expect(source('./projects/views/ProjectInspirationPicker.vue')).toContain('color: #5565DF;')
  })

  it('蓝色图标继续读取主题强调色，业务源码不再残留旧 iOS 蓝硬编码', () => {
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
    }
  })

  it('默认态蓝色图标使用 #5565DF 的强调色，而不是悬停深蓝', () => {
    expect(source('./views/CollagePage.vue')).toMatch(/\.empty-icon \{[^}]*color:var\(--accent\)/)
    expect(source('./views/EditorPage.vue')).toMatch(/\.detail-tag-more \{[^}]*color: var\(--accent\)/)
    const styles = source('./style.css')
    for (const selector of ['.statistics-summary-icon', '.statistics-card-icon', '.statistics-rank']) {
      const line = styles.split('\n').find(item => item.startsWith(`${selector} `)) || ''
      expect(line, selector).toContain('color: var(--accent);')
    }
  })
})
