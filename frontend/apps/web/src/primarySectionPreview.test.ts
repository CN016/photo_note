import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Router } from 'vue-router'
import { loadPrimarySectionPreview } from './primarySectionPreview'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('跟手滑动的真实相邻页面预览', () => {
  it('按路由记录加载动态页面组件并缓存同一路径，不在拖动过程中重复触发加载', async () => {
    const page = { name: 'PreviewPage' }
    const loader = vi.fn(async () => ({ default: page }))
    const router = {
      resolve: (path: string) => ({ path, matched: [{ components: { default: loader } }] }),
    } as unknown as Router
    await expect(loadPrimarySectionPreview(router, '/__preview_loader__')).resolves.toBe(page)
    await expect(loadPrimarySectionPreview(router, '/__preview_loader__')).resolves.toBe(page)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('兼容已经解析好的组件对象，并在路由不存在时返回空', async () => {
    const page = { name: 'ExistingPage' }
    const router = {
      resolve: (path: string) => ({ path, matched: path.includes('missing') ? [] : [{ components: { default: page } }] }),
    } as unknown as Router
    await expect(loadPrimarySectionPreview(router, '/__preview_existing__')).resolves.toBe(page)
    await expect(loadPrimarySectionPreview(router, '/__preview_missing__')).resolves.toBeNull()
  })

  it('预览组件为页面提供独立路由上下文，并在 inert 层中直接渲染真实组件', () => {
    const preview = source('./components/PrimarySectionPreview.vue')
    const app = source('./App.vue')
    expect(preview).toContain('provide(routeLocationKey, previewRoute)')
    expect(preview).toContain('provide(matchedRouteKey, computed(() => previewRecord))')
    expect(preview).toContain('provide(routerViewLocationKey, shallowRef(previewRoute))')
    expect(preview).toContain('leaveGuards: new Set(), updateGuards: new Set()')
    expect(preview).toContain('<component :is="component" v-if="component" />')
    expect(app).toContain('<PrimarySectionPreview :key="primarySwipePreview.path" :path="primarySwipePreview.path" />')
    expect(app).toContain('inert')
    expect(app).not.toContain('primary-swipe-preview-content')
  })
})
