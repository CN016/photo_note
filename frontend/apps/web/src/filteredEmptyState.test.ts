import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(source(path)) as Record<string, unknown>

const projectsPage = source('./views/ProjectsPage.vue')
const messagesPage = source('./views/MessagesPage.vue')
const ledgerPage = source('./views/LedgerPage.vue')
const delivery = source('./components/DeliveryWorkspace.vue')
const consolePage = source('./views/ConsolePage.vue')

const projectsZh = json('./i18n/projects.zh-CN.json')
const projectsEn = json('./i18n/projects.en-US.json')
const messagesZh = json('./i18n/messages.zh-CN.json')
const messagesEn = json('./i18n/messages.en-US.json')
const ledgerZh = json('./i18n/ledger.zh-CN.json')
const ledgerEn = json('./i18n/ledger.en-US.json')
const deliveryZh = json('./i18n/delivery.zh-CN.json')
const deliveryEn = json('./i18n/delivery.en-US.json')
const publicDeliveryZh = json('./i18n/public-delivery.zh-CN.json')
const publicDeliveryEn = json('./i18n/public-delivery.en-US.json')
const consoleZh = json('./i18n/console.zh-CN.json')
const consoleEn = json('./i18n/console.en-US.json')

/** 中文与英文页面命名空间必须保持同键，空态新增文案不得只补一种语言。 */
function expectKeyParity(zh: Record<string, unknown>, en: Record<string, unknown>, namespace: string): void {
  expect(Object.keys(en).sort(), namespace).toEqual(Object.keys(zh).sort())
}

describe('r56 筛选空态文案：有筛选时不得误报数据为空', () => {
  it('拍摄策划按日期、搜索、状态与组合条件区分空态，并提供清除筛选', () => {
    expect(projectsPage).toContain('const projectFiltersActive = computed(() => Boolean(query.value.trim() || activeShotStatus.value || selectedDate.value))')
    expect(projectsPage).toContain('if (selectedDate.value) return t(hasQuery || hasStatus ? \'projects.dateFilteredEmpty\' : \'projects.dateEmpty\')')
    expect(projectsPage).toContain("if (hasQuery) return t('projects.searchEmpty')")
    expect(projectsPage).toContain("if (hasStatus) return t('projects.statusEmpty')")
    expect(projectsPage).toContain('<h2>{{ projectFilteredEmptyTitle }}</h2>')
    expect(projectsPage).toContain('<el-button v-if="projectFiltersActive" @click="clearProjectFilters">{{ t(\'projects.clearFilters\') }}</el-button>')
    expect(projectsPage).toContain("if (hadQuery) void nextTick(() => loadProjects())")
    // 移动端仍隐藏“没有任何策划”的新建提示按钮，但筛选空态必须展示清除筛选。
    expect(source('./style.css')).toContain('.projects-empty:not(.projects-filter-empty) .el-button,')
    expectKeyParity(projectsZh, projectsEn, 'projects')
    expect(projectsZh.dateEmpty).toBe('所选日期暂无拍摄策划')
    expect(projectsZh.dateFilteredEmpty).toBe('所选日期内没有符合条件的拍摄策划')
    expect(projectsZh.filteredEmpty).toBe('当前筛选条件下没有拍摄策划')
  })

  it('消息中心“未读”筛选为空时显示没有未读消息，而不是没有消息', () => {
    expect(messagesPage).toContain("t(filter === 'unread' ? 'emptyUnread' : 'empty')")
    expectKeyParity(messagesZh, messagesEn, 'messages')
    expect(messagesZh.emptyUnread).toBe('没有未读消息')
    expect(messagesEn.emptyUnread).toBe('No unread messages')
  })

  it('账本筛选生效而无可显示记录时，桌面日历与移动议程都改用筛选空态', () => {
    const filteredHint = "t(ledgerFiltersActive ? 'calendar.noFilteredRecords' : 'calendar.noRecords')"
    expect(ledgerPage.split(filteredHint).length - 1).toBe(2)
    expectKeyParity(ledgerZh, ledgerEn, 'ledger')
    expect((ledgerZh.calendar as Record<string, unknown>).noFilteredRecords).toBe('当前筛选条件下没有正式记录')
    expect((ledgerEn.calendar as Record<string, unknown>).noFilteredRecords).toBe('No completed entries match the current filters')
  })

  it('交付任务搜索或状态筛选为空时显示条件空态并可清除条件；公开与私有命名空间同键', () => {
    expect(delivery).toContain(":description=\"tr(search.trim()||taskFilter?'noTasksFiltered':'noTasks')\"")
    expect(delivery).toContain("<el-button v-if=\"search.trim()||taskFilter\" @click=\"search='';taskFilter=''\">{{ tr('clearFilters') }}</el-button>")
    expect(deliveryZh.noTasksFiltered).toBe('当前筛选条件下没有交付任务')
    expect(deliveryEn.noTasksFiltered).toBe('No deliveries match the current filters')
    expect(publicDeliveryZh.noTasksFiltered).toBe(deliveryZh.noTasksFiltered)
    expect(publicDeliveryEn.noTasksFiltered).toBe(deliveryEn.noTasksFiltered)
    expectKeyParity(deliveryZh, deliveryEn, 'delivery')
    expectKeyParity(publicDeliveryZh, publicDeliveryEn, 'public-delivery')
  })

  it('反馈中心按状态筛选为空时显示当前状态无反馈，而不是从未收到反馈', () => {
    expect(consolePage).toContain("t(feedbackStatus ? 'console.noFeedbackFiltered' : 'console.noFeedback')")
    expectKeyParity(consoleZh, consoleEn, 'console')
    expect(consoleZh.noFeedbackFiltered).toBe('当前状态下没有反馈。')
    expect(consoleEn.noFeedbackFiltered).toBe('No feedback with this status.')
  })
})
