import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TokenPair } from './types'

vi.mock('./config', () => ({ API_REQUEST_ORIGIN: '' }))

const pair = (orgid: number, version: number, access = `access-${version}`): TokenPair => ({
  access_token: access, refresh_token: `refresh-${version}`, token_type: 'Bearer', expires_in: 60,
  refresh_expires_in: 600, orgid, session_id: 'same-browser-session', session_version: version,
})

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
  const windowStub = new EventTarget()
  Object.assign(windowStub, { setTimeout, clearTimeout })
  vi.stubGlobal('window', windowStub)
  vi.stubGlobal('navigator', { locks: { request: async (_: string, _options: unknown, action: () => unknown) => action() } })
  vi.stubGlobal('BroadcastChannel', class { addEventListener() {} postMessage() {} })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('幂等 GET 请求的瞬时失败恢复', () => {
  it('网络中断后按退避自动重拉 JSON 列表，不把一次断线当成空结果', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ data: { items: ['recovered'] } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await import('./client')
    client.acceptTokenPair(pair(-1, 1))
    const pending = client.api.tags()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(350)
    await vi.advanceTimersByTimeAsync(900)
    await expect(pending).resolves.toEqual({ items: ['recovered'] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('二进制缩略图在 503 与响应体中途失败后整段重试并返回完整 Blob', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { code: 'http_503', message: 'busy' } }, { status: 503 }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: async () => { throw new TypeError('terminated') },
      })
      .mockResolvedValueOnce(new Response(new Blob(['thumbnail-bytes']), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await import('./client')
    client.acceptTokenPair(pair(-1, 1))
    const pending = client.api.thumbnail('work-key')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(350)
    await vi.advanceTimersByTimeAsync(900)
    const blob = await pending
    expect(await blob.text()).toBe('thumbnail-bytes')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('404 与有副作用的 POST 网络失败不自动重放', async () => {
    const notFound = vi.fn(async () => Response.json({ error: { code: 'not_found' } }, { status: 404 }))
    vi.stubGlobal('fetch', notFound)
    const client = await import('./client')
    client.acceptTokenPair(pair(-1, 1))
    await expect(client.api.tags()).rejects.toMatchObject({ status: 404 })
    expect(notFound).toHaveBeenCalledTimes(1)

    const broken = vi.fn(async () => { throw new TypeError('fetch failed') })
    vi.stubGlobal('fetch', broken)
    await expect(client.api.createTag('new')).rejects.toMatchObject({ code: 'network' })
    expect(broken).toHaveBeenCalledTimes(1)
  })

  it('重试等待期间切换空间时不向新空间重放旧请求', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ data: { items: [] } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await import('./client')
    client.acceptTokenPair(pair(-1, 1, 'old-access'))
    const pending = client.api.tags()
    const rejected = expect(pending).rejects.toMatchObject({ code: 'space_changed' })
    await vi.advanceTimersByTimeAsync(0)
    client.acceptTokenPair(pair(22, 2, 'new-access'))
    await vi.advanceTimersByTimeAsync(350)
    await rejected
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
