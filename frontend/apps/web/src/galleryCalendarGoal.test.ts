import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const calendar = source('./components/InspirationCalendarSearch.vue')

/** 取两个标记之间的源码，避免断言依赖整段 SFC 的排版。 */
function sliceBetween(text: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from + start.length)
  expect(from, `缺少 ${start}`).toBeGreaterThan(-1)
  expect(to, `缺少 ${end}`).toBeGreaterThan(from)
  return text.slice(from, to)
}

/** 递归展开语言 JSON 的叶子键，确认目标文案新增后中英文仍完全同键。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('存图目标融进日历', () => {
  it('目标活动按年份缓存，切月复用，跨年与账号切换按代次隔离', () => {
    expect(calendar).toContain("import { api } from '../api/client'")
    expect(calendar).toContain('InspirationGoalStatus')
    expect(calendar).toContain('const activityByYear = ref<Record<number, InspirationGoalStatus>>({})')
    expect(calendar).toContain('const activityVersions = new Map<number, number>()')
    expect(calendar).toContain('const activityInflight = new Map<number, Promise<void>>()')
    expect(calendar).toContain('let activityEpoch = 0')
    const loader = sliceBetween(calendar, 'function loadActivity(', 'function refreshActivity()')
    expect(loader).toContain('if (!force && activityByYear.value[year]) return')
    expect(loader).toContain('const pending = activityInflight.get(year)')
    expect(loader).toContain('if (pending) return pending')
    expect(loader).toContain('activityInflight.set(year, task)')
    expect(loader).toContain('if (activityInflight.get(year) === task) activityInflight.delete(year)')
    expect(loader).toContain('const epoch = activityEpoch')
    expect(loader).toContain('activityVersions.get(year) ?? 0')
    expect(loader).toContain('await api.inspirationActivity(year)')
    expect(loader).toContain('if (epoch !== activityEpoch || activityVersions.get(year) !== version) return')
    expect(loader).toContain('activityByYear.value = { ...activityByYear.value, [year]: result }')
    const refresh = sliceBetween(calendar, 'function refreshActivity()', 'function ensureAdjacentSummaries()')
    expect(refresh).toContain('activityByYear.value[effectiveYear.value]')
    expect(refresh).toContain('void loadActivity(effectiveYear.value, true)')
    const adjacent = sliceBetween(calendar, 'function ensureAdjacentSummaries()', 'async function load()')
    expect(adjacent).toContain('void loadActivity(Number(month.slice(0, 4)))')
    const loaderBody = sliceBetween(calendar, 'async function load()', 'async function openGoal()')
    expect(loaderBody).toContain('void loadActivity(effectiveYear.value)')
    expect(loaderBody.indexOf('void loadActivity(effectiveYear.value)')).toBeLessThan(loaderBody.indexOf('api.inspirationBrowseSummary'))
    const account = sliceBetween(calendar, "watch(() => [auth.orgid, auth.user?.business_id, auth.sessionVersion]", 'timer = window.setInterval')
    expect(account).toContain('activityEpoch += 1')
    expect(account).toContain('activityByYear.value = {}')
    expect(account).toContain('activityVersions.clear()')
    expect(account).toContain('activityInflight.clear()')
    expect(account).toContain('goalOpen.value = false')
    const unmount = sliceBetween(calendar, 'onBeforeUnmount(() =>', '</script>')
    expect(unmount).toContain('activityEpoch += 1')
  })

  it('目标进度使用活动接口的历史存图计数，不与当前现存图片徽标混用', () => {
    const monthGoal = sliceBetween(calendar, 'const monthGoal = computed', 'const monthGoalStyle')
    expect(monthGoal).toContain('const days = activityDayMaps.value[effectiveYear.value]')
    expect(monthGoal).toContain('if (!day.startsWith(effectiveMonth.value) || !row.target || row.target <= 0) continue')
    expect(monthGoal).toContain('saved += row.saved_count')
    expect(monthGoal).toContain('target += row.target')
    expect(monthGoal).not.toContain('dayCount(')
    const target = sliceBetween(calendar, 'function dayGoalStyle(', 'function dayGoalLabel(')
    expect(target).toContain('const target = dayTarget(day, month)')
    expect(target).toContain('const saved = dayActivity(day, month)?.saved_count || 0')
    expect(target).toContain("'--goal-progress'")
    const label = sliceBetween(calendar, 'function dayGoalLabel(', 'function jumpDayCount(')
    expect(label).toContain("t('gallery.library.goalDay'")
    expect(label).toContain("t('gallery.library.achieved')")
    expect(label).toContain('row.saved_count >= row.target')
    expect(calendar).toContain('function dayLabel(day: string, month = effectiveMonth.value): string')
    expect(calendar).toContain('${goal ? ` · ${goal}` : \'\'}')
  })

  it('标题内目标胶囊显示月度累计，日期格底部用静态细线显示每日进度', () => {
    const trigger = sliceBetween(calendar, 'class="calendar-goal-trigger"', '</header>')
    expect(trigger).toContain(':aria-label="goalTriggerLabel"')
    expect(trigger).toContain('@click="openGoal"')
    expect(trigger).toContain('class="calendar-goal-ring"')
    expect(trigger).toContain('<el-icon><Aim /></el-icon>')
    expect(trigger).toContain("monthGoal.target ? `${goalNumber(monthGoal.saved)}/${goalNumber(monthGoal.target)}` : t('gallery.library.goalChip')")
    expect(trigger).toContain("t('gallery.library.goalMonthShort')")
    const ring = sliceBetween(calendar, '.calendar-goal-ring::before {', '.calendar-goal-ring.is-off::before')
    expect(ring).toContain('conic-gradient(var(--accent) var(--goal-month-progress, 0%)')
    expect(ring).toContain('radial-gradient(farthest-side')
    expect(ring).toContain('mask:')
    const day = sliceBetween(calendar, '<button\n                v-if="day"', '<span v-else class="calendar-search-empty"')
    expect(day).toContain("'has-goal': dayTarget(day, page.key) > 0, 'is-goal-met': dayGoalMet(day, page.key)")
    expect(day).toContain(':style="dayGoalStyle(day, page.key)"')
    const bar = sliceBetween(calendar, '.calendar-search-day.has-goal::after {', '.calendar-search-day.has-goal.is-goal-met::after')
    expect(bar).toContain('position: absolute')
    expect(bar).toContain('height: 2px')
    expect(bar).toContain('linear-gradient(90deg, var(--accent) 0 var(--goal-progress, 0%)')
    expect(bar).not.toContain('animation:')
    expect(calendar).toContain('.calendar-search-day.has-goal.is-goal-met::after { background: var(--accent); }')
    expect(calendar).toContain('.calendar-search-day.is-goal-met:not(.selected) .calendar-search-day-count { background: var(--accent); color: var(--on-accent); }')
    // 每日细线与目标环都用 O(1) Map 查找，不为日期创建额外组件或独立请求。
    expect(calendar).toContain('function dayActivity(day: string, month: string)')
    expect(calendar).toContain('return activityDayMaps.value[Number(month.slice(0, 4))]?.get(day)')
    expect(calendar).not.toContain('InspirationThumbnail')
  })

  it('目标设置从日历标题按需打开，保存后刷新当前与浏览年份并处理空间切换', () => {
    expect(calendar).toContain('class="calendar-goal-dialog"')
    expect(calendar).toContain('append-to-body')
    expect(calendar).toContain('v-model="goalOpen"')
    expect(calendar).toContain('v-model="goalDraft.enabled"')
    expect(calendar).toContain('v-model="goalDraft.target"')
    expect(calendar).toContain('v-model="goalDraft.reminder_time"')
    expect(calendar).toContain('@click="saveGoal"')
    const open = sliceBetween(calendar, 'async function openGoal()', 'async function saveGoal()')
    expect(open).toContain('if (!activityByYear.value[year]) await loadActivity(year, true)')
    expect(open).toContain('if (!status)')
    expect(open).toContain("ElMessage.error(t('gallery.library.loadError'))")
    expect(open).toContain('enabled: status.goal.enabled')
    expect(open).toContain('target: status.goal.target || 5')
    expect(open).toContain("reminder_time: status.goal.reminder_time || '20:00'")
    expect(open).toContain('goalOpen.value = true')
    const save = sliceBetween(calendar, 'async function saveGoal()', ' * 按跳转面板所选月份读取每日图片数量')
    expect(save).toContain('await api.saveInspirationGoal(goalDraft.value)')
    expect(save).toContain('if (epoch !== activityEpoch) return')
    expect(save).toContain('goalOpen.value = false')
    expect(save).toContain('new Set([Number(today.value.slice(0, 4)), effectiveYear.value])')
    expect(save).toContain('Promise.all([...years].map(year => loadActivity(year, true)))')
    expect(save).toContain("goalError.value = t('gallery.library.goalError')")
    expect(save).toContain('if (epoch === activityEpoch) goalSaving.value = false')
  })

  it('320px 窄屏只保留目标环，桌面显示本月说明，减少动态效果时关闭过渡', () => {
    expect(calendar).toContain('.calendar-search-heading { display: flex; flex: 0 0 var(--calendar-heading); align-items: center; justify-content: center; position: relative;')
    expect(calendar).toContain('.calendar-goal-trigger { position: absolute; top: 50%; right: 0; display: inline-flex; height: 24px;')
    const tiny = sliceBetween(calendar, '@media (max-width: 360px) {', '/* 年月日跳转面板')
    expect(tiny).toContain('.calendar-goal-trigger { width: 24px; max-width: 24px; justify-content: center; padding: 0; }')
    expect(tiny).toContain('.calendar-goal-value, .calendar-goal-caption { display: none; }')
    const desktop = sliceBetween(calendar, '@media (min-width: 701px) {', '/* ≤360 小屏')
    expect(desktop).toContain('.calendar-goal-trigger { height: 28px; max-width: 154px;')
    expect(desktop).toContain('.calendar-goal-caption { display: inline; }')
    expect(calendar).toContain('.calendar-search-day, .calendar-search-nav, .calendar-search-track, .calendar-goal-trigger { transition: none; }')
  })

  it('目标胶囊、月累计说明与每日结果的中英文键齐全且同键', () => {
    const zh = JSON.parse(source('./i18n/gallery.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('./i18n/gallery.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    const zhLibrary = zh.library as Record<string, string>
    const enLibrary = en.library as Record<string, string>
    for (const key of ['goalChip', 'goalOpen', 'goalMonthShort', 'goalMonthTitle', 'goalDay']) {
      expect(zhLibrary[key], `zh ${key}`).toBeTruthy()
      expect(enLibrary[key], `en ${key}`).toBeTruthy()
    }
    expect(zhLibrary.goalMonthTitle).toContain('{saved}')
    expect(zhLibrary.goalMonthTitle).toContain('{target}')
    expect(enLibrary.goalMonthTitle).toContain('{saved}')
    expect(enLibrary.goalMonthTitle).toContain('{target}')
    expect(zhLibrary.goalDay).toContain('{count}')
    expect(zhLibrary.goalDay).toContain('{goal}')
    expect(enLibrary.goalDay).toContain('{count}')
    expect(enLibrary.goalDay).toContain('{goal}')
  })
})
