import type { Router } from 'vue-router'
import { loadPrimarySectionPreview } from './primarySectionPreview'

/** 只预取应用内部业务路由，不把接口、下载或公开分享地址当作页面 chunk。 */
const SKIP_PREFIX = /^\/(?:api|files|assets|android-updates|releases|download|book|q|p|d)(?:\/|$)/
const prefetched = new Set<string>()

/** 触发一次路由组件预取；同一路径只发起一次，失败后允许下次交互重试。 */
export function prefetchRoutePath(router: Router, path: string): void {
  if (!path.startsWith('/') || path.startsWith('//') || SKIP_PREFIX.test(path)) return
  let resolved: ReturnType<Router['resolve']>
  try { resolved = router.resolve(path) } catch { return }
  if (!resolved.name || resolved.meta?.public || resolved.name === 'maintenance') return
  const key = resolved.fullPath
  if (prefetched.has(key)) return
  prefetched.add(key)
  void loadPrimarySectionPreview(router, path).then(component => { if (!component) prefetched.delete(key) })
}

/**
 * 在用户悬停、按下或聚焦站内链接时预加载目标路由组件，让页面切换时不再等待动态 import。
 * 监听器只做事件委托，不改变链接本身行为；触摸设备在按下时即开始加载。
 */
export function installRoutePrefetch(router: Router): () => void {
  let frame = 0
  let pending = ''
  const flush = () => {
    frame = 0
    const path = pending
    pending = ''
    if (path) prefetchRoutePath(router, path)
  }
  const schedule = (event: Event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest<HTMLAnchorElement>('a[href]')
    if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return
    const href = anchor.getAttribute('href') || ''
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return
    let url: URL
    try { url = new URL(anchor.href, location.href) } catch { return }
    if (url.origin !== location.origin) return
    pending = `${url.pathname}${url.search}${url.hash}`
    if (!frame) frame = requestAnimationFrame(flush)
  }
  const events: Array<[string, AddEventListenerOptions | boolean]> = [
    ['pointerover', { passive: true }],
    ['pointerdown', { passive: true }],
    ['touchstart', { passive: true }],
    ['focusin', true],
  ]
  for (const [name, options] of events) window.addEventListener(name, schedule, options)
  return () => {
    if (frame) cancelAnimationFrame(frame)
    for (const [name, options] of events) window.removeEventListener(name, schedule, options)
  }
}
