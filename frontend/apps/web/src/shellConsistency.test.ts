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

  it('移动端底栏只保留灵感库、策划、日程、我的四个一级入口，并按四列等分', () => {
    const header = source('./components/AppHeader.vue')
    const start = header.indexOf('class="mobile-navigation-bar"')
    const end = header.indexOf('</nav>', start)
    const mobileNav = header.slice(start, end)
    expect(mobileNav.match(/class="mobile-nav-item"/g)).toHaveLength(4)
    const routes = ['/inspirations', '/projects', '/schedule', '/profile']
    const positions = routes.map(path => mobileNav.indexOf(`to="${path}"`))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect([...positions].sort((first, second) => first - second)).toEqual(positions)
    expect(mobileNav).not.toContain('to="/workbench"')
    expect(mobileNav).not.toContain('to="/portfolios"')

    const styles = source('./style.css')
    expect(styles.match(/\.mobile-nav \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/g)).toHaveLength(2)
    expect(styles).not.toMatch(/\.mobile-nav \{[^}]*repeat\(5,/)
  })

  it('四项底栏文案在中英文中同键且中文为产品指定名称', () => {
    const zh = JSON.parse(source('./i18n/common.zh-CN.json')) as Record<string, string>
    const en = JSON.parse(source('./i18n/common.en-US.json')) as Record<string, string>
    const keys = ['mobileInspirations', 'mobileProjects', 'mobileSchedule', 'mobileProfile']
    expect(keys.map(key => zh[key])).toEqual(['灵感库', '策划', '日程', '我的'])
    for (const key of keys) expect(en[key]).toBeTruthy()
  })
})
