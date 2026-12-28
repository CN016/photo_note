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

/** 去掉注释后检查代码里没有硬编码中文或伪造的事件类型。 */
function withoutComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const page = source('./PlanningMessagesPage.vue')
const index = source('../i18n/index.ts')
const zh = json('../i18n/planningMessages.zh-CN.json')
const en = json('../i18n/planningMessages.en-US.json')
const messagesZh = json('../i18n/messages.zh-CN.json')
const messagesEn = json('../i18n/messages.en-US.json')

const PLANNING_KEYS = [
  'title', 'subtitle', 'back', 'filterLabel', 'all', 'unread', 'markAllRead', 'unreadLabel',
  'readState', 'unreadState', 'loading', 'loadFailed', 'retry', 'empty', 'emptyUnread', 'emptyHint',
  'openDelivery', 'markReadFailed', 'truncated',
]
const DELIVERY_EVENT_SUFFIXES = [
  'selection_submitted', 'reopen', 'publish_final', 'revision_requested', 'return_revision',
  'revision_resolved', 'received', 'export_completed', 'export_failed',
]

/** 锁定策划总结消息页只复用真实交付事件、逐条标记已读并进入选片项目，不伪造尾款/加片类消息。 */
describe('策划总结消息页', () => {
  it('只通过 loadPlanningMessages 读取通知，逐条标记已读而不调用全局全部已读', () => {
    expect(page).toContain("import { loadPlanningMessages } from '../planningMessages'")
    expect(page).not.toContain('markAllNotificationsRead')
    expect(page).not.toContain('api.notifications')
    expect(page).toContain('const unread = items.value.filter(item => !item.read_at)')
    expect(page).toContain('const results = await Promise.allSettled(unread.map(item => api.markNotificationRead(item.business_id)))')
    // 全部已读只处理当前列表里的未读策划消息，失败项保留未读并统一提示。
    expect(page).toContain('if (failed) ElMessage.error(t(\'markReadFailed\'))')
    expect(page).toContain('if (!unread.length || busy.value) return')
  })

  it('点击消息先 markNotificationRead 再跳转 /delivery/tasks/:id，并同步共享未读角标', () => {
    const openStart = page.indexOf('async function openItem(')
    const openEnd = page.indexOf('\n}', openStart)
    const openBody = page.slice(openStart, openEnd)
    const markIndex = openBody.indexOf('if (!await markRead(item)) return')
    const pushIndex = openBody.indexOf('if (item.resource_business_id) await router.push(`/delivery/tasks/${encodeURIComponent(item.resource_business_id)}`)')
    expect(markIndex).toBeGreaterThanOrEqual(0)
    expect(pushIndex).toBeGreaterThan(markIndex)
    // 没有关联选片项目的消息只标记已读，不跳转。
    expect(openBody).toContain('if (item.resource_business_id) await router.push')
    expect(page).toContain('await api.markNotificationRead(item.business_id)')
    expect(page).toContain('item.read_at = new Date().toISOString()')
    expect(page).toContain('appShell.decrementUnreadCount(auth.user?.business_id ?? \'\')')
  })

  it('标题复用 messages.delivery_* 键并在缺键时回退 messages.title，正文使用 messages.deliveryBody', () => {
    expect(page).toContain("const suffix = item.event_type.startsWith('delivery.') ? item.event_type.slice('delivery.'.length) : ''")
    expect(page).toContain('const key = `messages.delivery_${suffix}`')
    expect(page).toContain("return suffix && te(key) ? t(key) : t('messages.title')")
    expect(page).toContain('{{ t(\'messages.deliveryBody\') }}')
    // 本地 t() 包装：messages./common. 前缀直接读全局命名空间，其余默认落到 planningMessages。
    expect(page).toContain("const scoped = key.startsWith('messages.') || key.startsWith('common.') ? key : `planningMessages.${key}`")
  })

  it('不伪造尾款/加片类事件：无对应硬编码文案、事件判断或翻译键', () => {
    const code = withoutComments(page)
    expect(code).not.toContain('尾款')
    expect(code).not.toContain('加片')
    expect(code).not.toMatch(/final_payment|add_photos|finalPayment|addPhotos|balance_payment|extra_photos/)
    expect(code).not.toContain('event_type ===')
    expect(code).not.toContain('event_type ==')
    // 页面只按 delivery. 前缀解析事件标题，非 delivery 事件不会进入标题分支。
    expect(page).toContain("item.event_type.startsWith('delivery.')")
  })

  it('保留全部/未读筛选、未读计数、逐条全部已读、截断提示与加载/错误/空态', () => {
    expect(page).toContain("const filter = ref<'all' | 'unread'>('all')")
    expect(page).toContain('const unreadCount = computed(() => items.value.filter(item => !item.read_at).length)')
    expect(page).toContain("const visible = computed(() => filter.value === 'unread' ? items.value.filter(item => !item.read_at) : items.value)")
    expect(page).toContain('@click="filter = \'all\'"')
    expect(page).toContain('@click="filter = \'unread\'"')
    expect(page).toContain(':aria-pressed="filter === \'all\'"')
    expect(page).toContain(':aria-pressed="filter === \'unread\'"')
    expect(page).toContain('class="planning-mark-all"')
    expect(page).toContain('@click="markAllRead"')
    expect(page).toContain('v-if="unreadCount"')
    expect(page).toContain('v-if="truncated" class="planning-truncated"')
    expect(page).toContain("t('truncated', { count: items.length })")
    expect(page).toContain('v-if="loading" class="planning-state"')
    expect(page).toContain('v-else-if="error" class="planning-state is-error"')
    expect(page).toContain('@click="load"')
    expect(page).toContain('v-else-if="!visible.length" class="planning-empty"')
    expect(page).toContain("filter === 'unread' ? t('emptyUnread') : t('empty')")
    expect(page).toContain('v-for="item in visible"')
    expect(page).toContain(':class="{ \'is-unread\': !item.read_at }"')
    expect(page).toContain('@click="openItem(item)"')
  })

  it('planningMessages 中英文键集合一致、值非空并已注册；消息中心存在所有 delivery 事件标题与正文键', () => {
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    for (const [key, value] of [...leafEntries(zh), ...leafEntries(en)]) {
      expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true)
    }
    for (const key of PLANNING_KEYS) {
      expect(zh, `zh ${key}`).toHaveProperty(key)
      expect(en, `en ${key}`).toHaveProperty(key)
    }
    expect(index).toContain("import planningMessagesZh from './planningMessages.zh-CN.json'")
    expect(index).toContain("import planningMessagesEn from './planningMessages.en-US.json'")
    expect(index).toContain('planningMessages: planningMessagesZh')
    expect(index).toContain('planningMessages: planningMessagesEn')

    for (const suffix of DELIVERY_EVENT_SUFFIXES) {
      const key = `delivery_${suffix}`
      expect(typeof messagesZh[key] === 'string' && String(messagesZh[key]).trim().length > 0, `zh messages.${key}`).toBe(true)
      expect(typeof messagesEn[key] === 'string' && String(messagesEn[key]).trim().length > 0, `en messages.${key}`).toBe(true)
    }
    for (const key of ['title', 'deliveryBody']) {
      expect(typeof messagesZh[key] === 'string' && String(messagesZh[key]).trim().length > 0, `zh messages.${key}`).toBe(true)
      expect(typeof messagesEn[key] === 'string' && String(messagesEn[key]).trim().length > 0, `en messages.${key}`).toBe(true)
    }
    // 消息中心新增/修改任何 delivery_* 标题时，两种语言必须同时补齐。
    const deliveryKeys = (messages: Record<string, unknown>) => Object.keys(messages).filter(key => key.startsWith('delivery_')).sort()
    expect(deliveryKeys(messagesEn)).toEqual(deliveryKeys(messagesZh))
    expect(deliveryKeys(messagesZh)).toEqual(expect.arrayContaining(DELIVERY_EVENT_SUFFIXES.map(suffix => `delivery_${suffix}`)))
  })
})
