import { api } from './api/client'
import type { NoticeMessage } from './api/types'

/** 现有通知接口单页最多 100 条；策划总结消息需要在前端按事件类型筛选，所以分页读取后合并。 */
const PLANNING_MESSAGE_PAGE_SIZE = 100
/** 最多读取 10 页（1000 条）；异常大的历史消息量不会造成无限请求，调用方会提示仅显示最近消息。 */
const PLANNING_MESSAGE_MAX_PAGES = 10

/**
 * 判断一条站内通知是否属于“策划总结消息”。
 * 目前只聚合后端已有的交付/选片事件（客户提交选片、返修、精修发布、确认收片等）；
 * 结尾款、加片尚无对应的业务事件与数据，不在前端伪造。
 */
export function isPlanningMessage(item: NoticeMessage): boolean {
  return item.resource_type === 'delivery'
}

/** 兼容旧接口可能返回 null 的 payload/deliveries，避免单条异常通知导致整页崩溃。 */
function normalizeNotice(item: NoticeMessage): NoticeMessage {
  return {
    ...item,
    payload: item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload) ? item.payload : {},
    deliveries: Array.isArray(item.deliveries) ? item.deliveries : [],
  }
}

/**
 * 按时间倒序读取站内通知并筛选出交付/策划相关消息。
 * 返回 truncated 表示达到分页上限仍有更多历史通知未读取，页面应提示只展示最近消息。
 */
export async function loadPlanningMessages(): Promise<{ items: NoticeMessage[]; truncated: boolean }> {
  const all: NoticeMessage[] = []
  let truncated = false
  for (let page = 1; page <= PLANNING_MESSAGE_MAX_PAGES; page += 1) {
    const result = await api.notifications(page, PLANNING_MESSAGE_PAGE_SIZE, false)
    const batch = Array.isArray(result?.items) ? result.items.map(normalizeNotice) : []
    all.push(...batch)
    const total = typeof result?.total === 'number' ? result.total : 0
    if (batch.length < PLANNING_MESSAGE_PAGE_SIZE || page * PLANNING_MESSAGE_PAGE_SIZE >= total) break
    if (page === PLANNING_MESSAGE_MAX_PAGES) truncated = true
  }
  return { items: all.filter(isPlanningMessage), truncated }
}
