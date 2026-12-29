import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(source(path)) as Record<string, unknown>

/** 递归展开命名空间，锁定中英文键集合一致并逐个检查值非空。 */
function leafEntries(value: Record<string, unknown>, prefix = ''): Array<[string, unknown]> {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object' && !Array.isArray(child)
    ? leafEntries(child as Record<string, unknown>, `${prefix}${key}.`)
    : [[`${prefix}${key}`, child] as [string, unknown]])
}
const leafKeys = (value: Record<string, unknown>) => leafEntries(value).map(([key]) => key)

/** 去掉 HTML 与 JS 注释后用于检查模板/脚本没有硬编码中文文案。 */
function withoutComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const page = source('./DeliveryHubPage.vue')
const zh = json('../i18n/deliveryHub.zh-CN.json')
const en = json('../i18n/deliveryHub.en-US.json')

/** 锁定交付汇总页只有“作品集 / 选片项目”两个真实入口，并复用独立命名空间文案。 */
describe('交付汇总页', () => {
  it('h1 使用 deliveryHub.title，两个入口分别指向 /portfolios 与 /delivery/tasks', () => {
    expect(page).toContain('<h1>{{ t(\'deliveryHub.title\') }}</h1>')
    expect(page).toContain('<p>{{ t(\'deliveryHub.subtitle\') }}</p>')
    expect(page.match(/class="delivery-hub-card"/g)).toHaveLength(2)
    const portfoliosLink = '<RouterLink class="delivery-hub-card" to="/portfolios">'
    const tasksLink = '<RouterLink class="delivery-hub-card" to="/delivery/tasks">'
    expect(page).toContain(portfoliosLink)
    expect(page).toContain(tasksLink)
    expect(page.indexOf(portfoliosLink)).toBeLessThan(page.indexOf(tasksLink))
    expect(page).not.toContain('to="/workbench"')
    expect(page).not.toContain('to="/schedule"')
  })

  it('两张卡片复用各自标题/说明键，并保留交付汇总页样式类与移动端底部留白', () => {
    for (const key of ['portfolios', 'portfoliosDescription', 'selectionProjects', 'selectionProjectsDescription']) {
      expect(page, key).toContain(`t('deliveryHub.${key}')`)
    }
    expect(page).toContain('class="workspace-page delivery-hub-page"')
    expect(page).toContain('class="messages-main delivery-hub-main"')
    expect(page).toContain('class="delivery-hub-grid"')
    expect(page).toContain('.delivery-hub-card {')
    expect(page).toContain('.delivery-hub-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(page).toContain('@media (max-width: 768px)')
    expect(page).toContain('padding-bottom: calc(112px + env(safe-area-inset-bottom))')
    // r55：移动端两张入口卡同步缩小占位、图标与说明字号。
    expect(page).toContain('.delivery-hub-card { min-height: 74px; gap: 12px; padding: 12px 14px; border-radius: 18px; }')
    expect(page).toContain('.delivery-hub-icon { width: 38px; height: 38px; flex-basis: 38px; border-radius: 12px; font-size: 20px; }')
    expect(page).toContain('.delivery-hub-copy strong { font-size: 14.5px; }')
    expect(page).toContain('.delivery-hub-copy small { font-size: 11.5px; line-height: 1.45; }')
  })

  it('模板与脚本不硬编码中文文案，可见文字全部来自 deliveryHub 命名空间', () => {
    const code = withoutComments(page)
    // 仅允许 i18n 键与类名，不允许出现中文字符。
    expect(code).not.toMatch(/[\u4e00-\u9fff]/)
  })

  it('deliveryHub 中英文键集合一致、值非空，命名空间已在 i18n/index.ts 注册', () => {
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    const entries = [...leafEntries(zh), ...leafEntries(en)]
    for (const [key, value] of entries) expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true)
    expect(leafKeys(zh).sort()).toEqual(['open', 'portfolios', 'portfoliosDescription', 'selectionProjects', 'selectionProjectsDescription', 'subtitle', 'title'])
    expect(zh.title).toBe('交付')
    expect(zh.portfolios).toBe('作品集')
    expect(zh.selectionProjects).toBe('选片项目')
    expect(en.title).toBe('Delivery')
    expect(en.portfolios).toBe('Portfolios')
    expect(en.selectionProjects).toBe('Selection projects')

    const index = source('../i18n/index.ts')
    expect(index).toContain("import deliveryHubZh from './deliveryHub.zh-CN.json'")
    expect(index).toContain("import deliveryHubEn from './deliveryHub.en-US.json'")
    expect(index).toContain('deliveryHub: deliveryHubZh')
    expect(index).toContain('deliveryHub: deliveryHubEn')
  })
})
