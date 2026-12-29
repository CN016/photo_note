import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 从 `<script setup lang="ts">` 中按花括号配对取出函数声明，用于在不启动 Vue 运行时的前提下验证纯判定函数。 */
function extractFunction(script: string, name: string): string {
  const start = script.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`AppHeader 缺少函数 ${name}`)
  const open = script.indexOf('{', start)
  let depth = 0
  for (let index = open; index < script.length; index += 1) {
    if (script[index] === '{') depth += 1
    else if (script[index] === '}') {
      depth -= 1
      if (depth === 0) return script.slice(start, index + 1)
    }
  }
  throw new Error(`AppHeader 函数 ${name} 未闭合`)
}

const header = source('./components/AppHeader.vue')
const scriptStart = header.indexOf('<script setup lang="ts">')
const scriptEnd = header.indexOf('</script>', scriptStart)
const headerScript = header.slice(scriptStart, scriptEnd)
const declarations = ['active', 'mobileActive', 'ariaMobileCurrent'].map(name => extractFunction(headerScript, name)).join('\n')
const compiled = ts.transpileModule(declarations, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText

type MobileRoute = { path: string; name?: string }
/**
 * 给提取出的底栏判定函数注入当前路由后真实执行。
 * mobileActive/ariaMobileCurrent 只读取 route.path，name 仅用于让测试路由对象更接近真实值。
 */
function headerFor(route: MobileRoute) {
  return new Function('route', `${compiled}\nreturn { active, mobileActive, ariaMobileCurrent }`)(route) as {
    active: (path: string) => boolean
    mobileActive: (path: string) => boolean
    ariaMobileCurrent: (path: string) => 'page' | 'location' | undefined
  }
}

const MOBILE_PATHS = ['/inspirations', '/projects', '/delivery', '/profile'] as const
type MobilePath = typeof MOBILE_PATHS[number]

/** 锁定 r44 移动底栏的高亮归属、独立壳条件与新的交付/策划消息路由，避免再次回到 /schedule 或 /workbench。 */
describe('r44 移动底栏高亮与路由壳', () => {
  it('交付高亮覆盖交付汇总、选片项目与作品集；我的覆盖账户、收支与消息；日程不再高亮', () => {
    const cases: Array<[string, Partial<Record<MobilePath, boolean>>]> = [
      ['/delivery', { '/delivery': true }],
      ['/delivery/tasks', { '/delivery': true }],
      ['/delivery/tasks/abc', { '/delivery': true }],
      ['/portfolios', { '/delivery': true }],
      ['/portfolios/abc', { '/delivery': true }],
      ['/profile', { '/profile': true }],
      ['/profile/security', { '/profile': true }],
      ['/ledger', { '/profile': true }],
      ['/ledger/records', { '/profile': true }],
      ['/messages', { '/profile': true }],
      ['/messages/abc', { '/profile': true }],
      ['/planning-messages', { '/profile': true }],
      ['/planning-messages/abc', { '/profile': true }],
      ['/schedule', {}],
      ['/inspirations', { '/inspirations': true }],
      ['/inspirations/abc', { '/inspirations': true }],
      ['/projects', { '/projects': true }],
      ['/projects/abc', { '/projects': true }],
      ['/project-reviews', { '/projects': true }],
    ]
    for (const [path, expected] of cases) {
      const mobile = headerFor({ path }).mobileActive
      for (const mobilePath of MOBILE_PATHS) {
        expect(mobile(mobilePath), `${path} → ${mobilePath}`).toBe(expected[mobilePath] ?? false)
      }
    }
  })

  it('aria-current 只在底栏一级落地页标记 page，子页使用 location，不相关页面不标记', () => {
    const cases: Array<[string, MobilePath, 'page' | 'location' | undefined]> = [
      ['/inspirations', '/inspirations', 'page'],
      ['/inspirations/abc', '/inspirations', 'location'],
      ['/projects', '/projects', 'page'],
      ['/project-reviews', '/projects', 'location'],
      ['/delivery', '/delivery', 'page'],
      ['/delivery/tasks', '/delivery', 'location'],
      ['/delivery/tasks/abc', '/delivery', 'location'],
      ['/portfolios', '/delivery', 'location'],
      ['/profile', '/profile', 'page'],
      ['/ledger', '/profile', 'location'],
      ['/messages', '/profile', 'location'],
      ['/planning-messages', '/profile', 'location'],
      ['/schedule', '/delivery', undefined],
      ['/schedule', '/profile', undefined],
    ]
    for (const [path, mobilePath, expected] of cases) {
      expect(headerFor({ path }).ariaMobileCurrent(mobilePath), `${path} → ${mobilePath}`).toBe(expected)
    }
  })

  it('独立交付列表显示专属菜单按钮，App.vue 只对 delivery-tasks 放开 AppHeader', () => {
    expect(header).toContain('<button v-if="route.name === \'delivery-tasks\'" class="standalone-menu-trigger"')
    expect(header.match(/class="standalone-menu-trigger"/g)).toHaveLength(1)
    // 交付汇总页不是 standalone；只有原交付工作区列表（delivery-tasks）继续使用独立壳。
    expect(header).not.toContain('<button v-if="route.name === \'delivery\'" class="standalone-menu-trigger"')
    const app = source('./App.vue')
    expect(app).toContain('<AppHeader v-if="auth.user && !route.meta.public && (!route.meta.standalone || route.name === \'delivery-tasks\')" />')
  })

  it('“我的”作为列表路由在移动端复用悬浮菜单入口，并恢复为与菜单同行的轻量居中标题', () => {
    // 列表路由统一使用左上悬浮菜单；旧工作台已移除，不再需要针对它的排除条件。
    expect(header).toContain('v-if="drawerListRoutes.has(String(route.name)) && !route.meta.standalone"')
    expect(source('./swiftui-theme.css')).toContain('#app:has(.mobile-list-menu-trigger) :is(.gallery-page-heading, .projects-heading, .delivery-hub-heading, .profile-heading)')
  })

  it('路由表：/delivery 为交付汇总页非 standalone，/delivery/tasks 为独立列表，详情与策划总结消息各自登记', () => {
    const router = source('./router.ts')
    const lines = router.split(/\r?\n/)
    const lineFor = (path: string) => {
      const line = lines.find(item => item.includes(`path: '${path}',`))
      if (!line) throw new Error(`router 缺少路由 ${path}`)
      return line
    }

    const delivery = lineFor('/delivery')
    expect(delivery).toContain("name: 'delivery'")
    expect(delivery).toContain("import('./views/DeliveryHubPage.vue')")
    expect(delivery).not.toContain('standalone')

    const tasks = lineFor('/delivery/tasks')
    expect(tasks).toContain("name: 'delivery-tasks'")
    expect(tasks).toContain("import('./views/DeliveryPage.vue')")
    expect(tasks).toContain('meta: { standalone: true }')

    const task = lineFor('/delivery/tasks/:id')
    expect(task).toContain("name: 'delivery-task'")
    expect(task).toContain("import('./views/DeliveryPage.vue')")
    expect(task).toContain('meta: { standalone: true }')

    const planning = lineFor('/planning-messages')
    expect(planning).toContain("name: 'planning-messages'")
    expect(planning).toContain("import('./views/PlanningMessagesPage.vue')")
    expect(planning).not.toContain('standalone')

    // 交付汇总页只由 /delivery 承载；原交付工作区列表仍使用 DeliveryPage。
    expect(router.match(/DeliveryHubPage\.vue/g)).toHaveLength(1)
  })

  it('相关入口保持交付汇总路径，旧工作台入口不再存在', () => {
    expect(source('./components/DeliveryWorkspace.vue')).toContain('to="/delivery/tasks"')
    expect(source('./projects/views/ProjectWorkflowPanel.vue')).toContain("path: '/delivery/tasks', query: { create:'1', project_id: props.source.business_id }")
    const router = source('./router.ts')
    expect(router).not.toContain('WorkbenchPage.vue')
    expect(source('./components/GlobalMessageButton.vue')).toContain('to="/inspirations"')
    expect(source('./components/GlobalMessageButton.vue')).not.toContain('/workbench')
  })

  it('移动端默认进入灵感库，旧 /workbench 地址重定向到灵感库', () => {
    const router = source('./router.ts')
    expect(router).toMatch(/if \(isWindowsPC\(\)\) return '\/delivery'\s+return '\/inspirations'/)
    expect(router).toContain("{ path: '/workbench', redirect: '/inspirations' }")
    expect(router).not.toContain("isMobile ? '/workbench'")
    const platform = source('./platform.ts')
    expect(platform).not.toContain("'/workbench'")
    expect(platform).toContain("void router.replace('/inspirations')")
  })
})
