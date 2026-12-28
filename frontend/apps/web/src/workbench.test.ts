import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(source(path)) as Record<string, unknown>

/** 文案键递归展开，用来锁定中英文工作台命名空间结构一致。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('极简工作台首页', () => {
  it('以灵感库和拍摄策划为主入口，复用全局导航抽屉', () => {
    const page = source('./views/WorkbenchPage.vue')
    expect(page).toContain('class="wb-topbar"')
    expect(page).toContain('class="wb-hero"')
    expect(page).toContain('class="wb-plan"')
    expect(page).toContain('setNavigationDrawer(true)')
    expect(page).not.toContain('overview-finance')
    expect(page).not.toContain('api.ledgerRecords')
  })

  it('工作台中英文文案键集合一致', () => {
    const zh = json('./i18n/workbench.zh-CN.json')
    const en = json('./i18n/workbench.en-US.json')
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
  })

  it('移动端工作台隐藏悬浮抽屉入口并使用独立底栏样式', () => {
    const header = source('./components/AppHeader.vue')
    expect(header).toContain("route.name !== 'workbench'")
    expect(header).toContain('workbench-mobile-nav')
    expect(header).toContain('common.mobileInspirations')
  })

  it('使用参考图淡紫蓝、参考图二靛蓝强调与 SwiftUI 系统字体、语义色令牌', () => {
    const styles = source('./style.css')
    expect(styles).toContain('--wb-iris: #b6bdf8')
    expect(styles).toContain('--wb-font: -apple-system, BlinkMacSystemFont')
    expect(styles).toContain('--wb-accent: #5565DF')
    expect(styles).toContain('--wb-accent: #8A96F2')
    expect(styles.match(/--wb-button: #5565DF/g)).toHaveLength(2)
    expect(styles.match(/--wb-button-hover: #4858CC/g)).toHaveLength(1)
    expect(styles.match(/--wb-button-hover: #6472E6/g)).toHaveLength(1)
    expect(styles).not.toContain('--wb-accent: #007AFF')
    expect(styles).not.toContain('--wb-button: #007AFF')
  })

  it('移动端工作台按视口宽度和高度缩放内容，并保持顶部栏与底部导航', () => {
    const page = source('./views/WorkbenchPage.vue')
    expect(page).toContain('ref="fitTopbar"')
    expect(page).toContain('ref="fitStage"')
    expect(page).toContain('ref="fitContent"')
    expect(page).toContain('height: 100dvh')
    expect(page).toContain('width: 430px')
    expect(page).toContain('--wb-content-scale')
    expect(page).toContain('window.visualViewport?.height')
    expect(page).toContain('mobileNavigation?.offsetHeight')
  })
})
