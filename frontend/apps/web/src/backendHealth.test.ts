import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api/config', () => ({ API_REQUEST_ORIGIN: '' }))

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('后端可用性探测', () => {
  it('路由切换复用已知结果，超时后只后台刷新，不阻塞页面切换', async () => {
    const fetchMock = vi.fn(async () => Response.json({ data: { status: 'ok', version: '1.0.0' } }))
    vi.stubGlobal('fetch', fetchMock)
    const health = await import('./backendHealth')
    await expect(health.checkBackendAvailability(true)).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    vi.setSystemTime(Date.now() + 40_000)
    await expect(health.checkBackendAvailability()).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    await Promise.resolve()
    expect(health.backendHealthState.available).toBe(true)
  })
})
