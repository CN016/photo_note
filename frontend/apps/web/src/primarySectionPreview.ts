import type { Component } from 'vue'
import type { Router } from 'vue-router'
import { primarySectionForRouteName, primarySwipeTarget } from './primaryNavigation'

/** 同一路由组件的加载 Promise 只执行一次；预览与真实路由页面共用浏览器模块缓存但各自保留实例。 */
const previewComponents = new Map<string, Promise<Component | null>>()

/**
 * 加载一级栏目目标页面的组件，供跟手滑动时直接渲染真实页面。
 * 路由使用动态 import；这里按路由记录调用加载函数，并兼容已加载的组件对象。
 */
export function loadPrimarySectionPreview(router: Router, path: string): Promise<Component | null> {
  const cached = previewComponents.get(path)
  if (cached) return cached
  const task = (async (): Promise<Component | null> => {
    try {
      const resolved = router.resolve(path)
      const record = resolved.matched[resolved.matched.length - 1]
      const raw = record?.components?.default
      if (!raw) return null
      if (typeof raw === 'function') {
        const loaded = await (raw as () => unknown)()
        if (loaded && typeof loaded === 'object' && 'default' in loaded) return (loaded as { default: Component }).default
        return loaded as Component
      }
      return raw as Component
    } catch {
      return null
    }
  })()
  previewComponents.set(path, task)
  void task.then(component => { if (!component) previewComponents.delete(path) })
  return task
}

/** 当前栏目稳定后预取相邻栏目的页面组件，让第一次跟手拖动时目标页面能立即挂载。 */
export function prewarmAdjacentPrimarySectionPreviews(router: Router, routeName: string | symbol | null | undefined): void {
  const section = primarySectionForRouteName(routeName)
  if (!section) return
  for (const direction of [-1, 1] as const) {
    const target = primarySwipeTarget(section, direction)
    if (target) void loadPrimarySectionPreview(router, target)
  }
}
