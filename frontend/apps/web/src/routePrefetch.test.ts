import { describe, expect, it, vi } from 'vitest'

const loader = vi.hoisted(() => vi.fn(async () => ({ name: 'PrefetchedPage' })))
vi.mock('./primarySectionPreview', () => ({ loadPrimarySectionPreview: loader }))

import { prefetchRoutePath } from './routePrefetch'

describe('站内路由组件预取', () => {
  it('只预取内部业务路由，同一路径不重复加载', async () => {
    const router = {
      resolve(path: string) {
        if (path === '/public') return { name: 'public', fullPath: path, meta: { public: true } }
        if (path === '/missing') return { name: undefined, fullPath: path, meta: {} }
        return { name: 'projects', fullPath: path, meta: {} }
      },
    } as never
    prefetchRoutePath(router, '/projects')
    prefetchRoutePath(router, '/projects')
    prefetchRoutePath(router, '/public')
    prefetchRoutePath(router, '/missing')
    prefetchRoutePath(router, '/api/v1/files')
    prefetchRoutePath(router, 'https://example.test/projects')
    await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(loader).toHaveBeenCalledWith(router, '/projects')
  })
})
