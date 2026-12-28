import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 锁定移动端项目详情壳与详情浮层的集成边界，防止样式编译或模态层级回归。 */
describe('移动端外壳与详情浮层一致性', () => {
  it('项目编辑底栏由全局选择器隐藏，避免 scoped CSS 把 body 本身隐藏', () => {
    const appHeader = source('./components/AppHeader.vue')
    const globalStyles = source('./style.css')
    expect(appHeader).not.toContain(':global(.project-editor-route) .mobile-navigation-bar')
    expect(globalStyles).toMatch(/\.project-editor-route \.mobile-navigation-bar[\s\S]*?display:\s*none\s*!important/)
  })

  it('图片属性与其他工具共用锚定玻璃浮层，不重新引入模态对话框', () => {
    const toolSurface = source('./components/EditorToolSurface.vue')
    expect(toolSurface).toContain('<el-popover')
    expect(toolSurface).not.toContain('<el-dialog')
    expect(toolSurface).toContain("panel === 'properties' ? 'bottom-end' : 'top'")
  })

  it('移动端底栏只保留灵感库、策划、交付、我的四个一级入口，并按四列等分', () => {
    const header = source('./components/AppHeader.vue')
    const start = header.indexOf('class="mobile-navigation-bar"')
    const end = header.indexOf('</nav>', start)
    const mobileNav = header.slice(start, end)
    expect(mobileNav.match(/class="mobile-nav-item"/g)).toHaveLength(4)
    const routes = ['/inspirations', '/projects', '/delivery', '/profile']
    const positions = routes.map(path => mobileNav.indexOf(`to="${path}"`))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect([...positions].sort((first, second) => first - second)).toEqual(positions)
    expect(mobileNav).not.toContain('to="/workbench"')
    expect(mobileNav).not.toContain('to="/schedule"')
    expect(mobileNav).not.toContain('to="/portfolios"')
    // r50：底栏改为纯图标，只保留 aria-label/title 读取原有中英文文案键，不让可见文字占用高度。
    const labelKeys = ['common.mobileInspirations', 'common.mobileProjects', 'common.mobileDelivery', 'common.mobileProfile']
    const labelPositions = labelKeys.map(key => mobileNav.indexOf(`:aria-label="t('${key}')"`))
    expect(labelPositions.every(position => position >= 0)).toBe(true)
    expect([...labelPositions].sort((first, second) => first - second)).toEqual(labelPositions)
    expect(mobileNav).not.toContain('common.mobileSchedule')
    expect(mobileNav).not.toContain('<small')

    const styles = source('./style.css')
    expect(styles.match(/\.mobile-nav \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/g)).toHaveLength(2)
    expect(styles).not.toMatch(/\.mobile-nav \{[^}]*repeat\(5,/)
  })

  it('四项底栏文案在中英文中同键且中文为产品指定名称', () => {
    const zh = JSON.parse(source('./i18n/common.zh-CN.json')) as Record<string, string>
    const en = JSON.parse(source('./i18n/common.en-US.json')) as Record<string, string>
    const keys = ['mobileInspirations', 'mobileProjects', 'mobileDelivery', 'mobileProfile']
    expect(keys.map(key => zh[key])).toEqual(['灵感库', '策划', '交付', '我的'])
    for (const key of keys) expect(en[key]).toBeTruthy()
    expect(en.mobileDelivery).toBe('Delivery')
    expect(en.mobileProfile).toBe('Profile')
    // r44：桌面侧栏/抽屉的 common.profile 与底栏 mobileProfile 统一为“我的”/“Profile”。
    expect(zh.profile).toBe('我的')
    expect(en.profile).toBe('Profile')
    expect(zh.mobileProfile).toBe('我的')
    expect(en.mobileProfile).toBe('Profile')
  })
})
