import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoticeMessage } from './api/types'

const state = vi.hoisted(() => ({ notifications: vi.fn() }))
vi.mock('./api/client', () => ({ api: { notifications: state.notifications } }))

import { isPlanningMessage, loadPlanningMessages } from './planningMessages'

/** 构造一条站内通知；默认是交付/选片事件，便于按页拼装分页场景。 */
function notice(id: string, overrides: Partial<NoticeMessage> = {}): NoticeMessage {
  return {
    business_id: id,
    event_type: 'delivery.selection_submitted',
    resource_type: 'delivery',
    resource_business_id: `project-${id}`,
    payload: {},
    read_at: null,
    created_at: '2026-12-28T10:00:00.000Z',
    deliveries: [],
    ...overrides,
  }
}

/** 非交付/策划通知：读取后应被过滤掉，但仍占用分页额度。 */
function other(id: string): NoticeMessage {
  return notice(id, { event_type: 'inspiration.compression_completed', resource_type: 'inspiration', resource_business_id: id })
}

/** 通知接口一页的结构；只保留被测代码读取的 items/total。 */
function pageOf(items: NoticeMessage[], total = items.length) {
  return { items, page: 1, page_size: 100, total, unread_count: 0 }
}

beforeEach(() => {
  state.notifications.mockReset()
})

/** 锁定策划总结消息读取：本地按 delivery 过滤、分页合并、上限截断与异常数据结构容错。 */
describe('策划总结消息数据读取', () => {
  it('仅把 resource_type 为 delivery 的通知视为策划总结消息', () => {
    expect(isPlanningMessage(notice('delivery'))).toBe(true)
    expect(isPlanningMessage(notice('inspiration', { resource_type: 'inspiration' }))).toBe(false)
    expect(isPlanningMessage(notice('empty', { resource_type: '' }))).toBe(false)
    expect(isPlanningMessage(notice('brand', { resource_type: 'brand' }))).toBe(false)
  })

  it('单页不足 100 条时只请求一次；按 100 条/页、全部消息范围读取并过滤非交付消息', async () => {
    // total 仍为 250，但第一页只返回 3 条：batch.length < 100 应直接停止，不再相信 total 继续翻页。
    state.notifications.mockResolvedValueOnce(pageOf([notice('a'), other('x'), notice('b')], 250))
    const result = await loadPlanningMessages()
    expect(result.items.map(item => item.business_id)).toEqual(['a', 'b'])
    expect(result.truncated).toBe(false)
    expect(state.notifications).toHaveBeenCalledTimes(1)
    expect(state.notifications).toHaveBeenNthCalledWith(1, 1, 100, false)
  })

  it('整页已取完 total 时停止翻页，避免无意义请求', async () => {
    const items = Array.from({ length: 100 }, (_, index) => notice(`m${index}`))
    state.notifications.mockResolvedValueOnce(pageOf(items, 100))
    const result = await loadPlanningMessages()
    expect(result.items).toHaveLength(100)
    expect(result.truncated).toBe(false)
    expect(state.notifications).toHaveBeenCalledTimes(1)
  })

  it('第一页全是非交付消息时继续翻页，第二页的交付消息能被取回', async () => {
    const first = Array.from({ length: 100 }, (_, index) => other(`x${index}`))
    // 150 条非交付（第一页 100 + 第二页 48）之后，第二页末尾有两条交付/策划消息。
    const second = [...Array.from({ length: 48 }, (_, index) => other(`y${index}`)), notice('d1'), notice('d2')]
    state.notifications.mockResolvedValueOnce(pageOf(first, 150)).mockResolvedValueOnce(pageOf(second, 150))
    const result = await loadPlanningMessages()
    expect(result.items.map(item => item.business_id)).toEqual(['d1', 'd2'])
    expect(result.truncated).toBe(false)
    expect(state.notifications).toHaveBeenCalledTimes(2)
    expect(state.notifications.mock.calls).toEqual([[1, 100, false], [2, 100, false]])
  })

  it('达到 10 页上限且第 10 页仍满、总数未取完时停止并标记 truncated', async () => {
    const pages = Array.from({ length: 10 }, (_, pageIndex) => {
      const items = Array.from({ length: 100 }, (_, index) => other(`p${pageIndex}-${index}`))
      if (pageIndex === 0) items[0] = notice('first-page-delivery')
      if (pageIndex === 9) items[0] = notice('last-page-delivery')
      return pageOf(items, 2500)
    })
    for (const page of pages) state.notifications.mockResolvedValueOnce(page)
    const result = await loadPlanningMessages()
    expect(result.items.map(item => item.business_id)).toEqual(['first-page-delivery', 'last-page-delivery'])
    expect(result.truncated).toBe(true)
    expect(state.notifications).toHaveBeenCalledTimes(10)
    expect(state.notifications.mock.calls.map(call => call[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(state.notifications).toHaveBeenNthCalledWith(10, 10, 100, false)
  })

  it('第 10 页刚好取完 total 时不算截断', async () => {
    const pages = Array.from({ length: 10 }, (_, pageIndex) => pageOf(
      Array.from({ length: 100 }, (_, index) => notice(`p${pageIndex}-${index}`)),
      1000,
    ))
    for (const page of pages) state.notifications.mockResolvedValueOnce(page)
    const result = await loadPlanningMessages()
    expect(result.items).toHaveLength(1000)
    expect(result.truncated).toBe(false)
    expect(state.notifications).toHaveBeenCalledTimes(10)
  })

  it('payload/deliveries 为 null 或非数组时不抛错并归一化为安全空值，合法数据原样保留', async () => {
    const deliveries = [{ business_id: 'delivery-1' }] as unknown as NoticeMessage['deliveries']
    const broken = notice('broken', {
      payload: null as unknown as NoticeMessage['payload'],
      deliveries: null as unknown as NoticeMessage['deliveries'],
    })
    const arrayPayload = notice('array', {
      payload: [] as unknown as NoticeMessage['payload'],
      deliveries: 'invalid' as unknown as NoticeMessage['deliveries'],
    })
    const valid = notice('valid', { payload: { day: '2026-12-28', saved_count: 3 }, deliveries })
    state.notifications.mockResolvedValueOnce(pageOf([broken, arrayPayload, valid], 3))
    const result = await loadPlanningMessages()
    expect(result.items.map(item => item.business_id)).toEqual(['broken', 'array', 'valid'])
    expect(result.items[0]?.payload).toEqual({})
    expect(result.items[0]?.deliveries).toEqual([])
    expect(result.items[1]?.payload).toEqual({})
    expect(result.items[1]?.deliveries).toEqual([])
    expect(result.items[2]?.payload).toEqual({ day: '2026-12-28', saved_count: 3 })
    expect(result.items[2]?.deliveries).toBe(deliveries)
    // 归一化只补安全空值，不修改业务标识、关联项目与已读状态。
    expect(result.items[0]).toMatchObject({
      business_id: 'broken',
      resource_type: 'delivery',
      resource_business_id: 'project-broken',
      read_at: null,
    })
  })

  it('接口返回缺少 items、items 非数组或整体为 null 时按空页处理，不抛错也不继续翻页', async () => {
    state.notifications
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ items: null, total: 0 })
      .mockResolvedValueOnce({ items: 'oops', total: 12 })
    await expect(loadPlanningMessages()).resolves.toEqual({ items: [], truncated: false })
    await expect(loadPlanningMessages()).resolves.toEqual({ items: [], truncated: false })
    await expect(loadPlanningMessages()).resolves.toEqual({ items: [], truncated: false })
    expect(state.notifications).toHaveBeenCalledTimes(3)
  })

  it('读取失败时向上抛出，由页面进入可重试错误态', async () => {
    state.notifications.mockRejectedValueOnce(new Error('offline'))
    await expect(loadPlanningMessages()).rejects.toThrow('offline')
    expect(state.notifications).toHaveBeenCalledTimes(1)
  })
})
