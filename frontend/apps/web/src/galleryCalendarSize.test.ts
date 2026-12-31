import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const gallery = source('./components/InspirationCalendarSearch.vue')
const projects = source('./components/ProjectCalendarSearch.vue')

/** 读取组件基础或桌面尺寸变量，按实际周数计算与两个日历相同的卡片高度。 */
function calendarHeight(component: string, desktop: boolean, weeks: number): number {
  const style = component.slice(component.indexOf('<style scoped>'))
  const start = desktop ? style.indexOf('@media (min-width: 701px)') : style.indexOf('--calendar-gap:')
  expect(start, desktop ? '缺少桌面尺寸' : '缺少基础尺寸').toBeGreaterThan(-1)
  const scope = desktop
    ? style.slice(start, style.indexOf('@media', start + 10))
    : style.slice(start, style.indexOf('@media', start))
  const values: Record<string, number> = {}
  for (const match of scope.matchAll(/--calendar-(heading|week|row|pad-y|pad-x):\s*(\d+)px;/g)) values[match[1]!] = Number(match[2])
  expect(values).toMatchObject({ heading: expect.any(Number), week: expect.any(Number), row: expect.any(Number), 'pad-y': expect.any(Number) })
  return values.heading! + values.week! + values.row! * weeks + values['pad-y']! * 2 + 4
}

describe('灵感库日历与拍摄策划日历尺寸一致', () => {
  it('两者共用移动端 24/14/28px 与桌面 28/16/34px 的标题、星期、行高和内边距变量', () => {
    for (const value of ['--calendar-gap: 2px;', '--calendar-heading: 24px;', '--calendar-week: 14px;', '--calendar-row: 28px;', '--calendar-pad-y: 6px;', '--calendar-pad-x: 8px;']) {
      expect(gallery, `灵感库缺少 ${value}`).toContain(value)
      expect(projects, `拍摄策划缺少 ${value}`).toContain(value)
    }
    for (const value of ['--calendar-gap: 4px;', '--calendar-heading: 28px;', '--calendar-week: 16px;', '--calendar-row: 34px;', '--calendar-pad-y: 8px;', '--calendar-pad-x: 12px;']) {
      expect(gallery, `灵感库桌面缺少 ${value}`).toContain(value)
      expect(projects, `拍摄策划桌面缺少 ${value}`).toContain(value)
    }
    const formula = 'height: calc(var(--calendar-heading) + var(--calendar-week) + var(--calendar-row) * var(--calendar-weeks, 6) + var(--calendar-pad-y) * 2 + 4px);'
    expect(gallery).toContain(formula)
    expect(projects).toContain(formula)
    expect(gallery).toContain(":style=\"{ '--calendar-weeks': calendarWeeks }\"")
    expect(projects).toContain(":style=\"{ '--calendar-weeks': calendarWeeks }\"")
    expect(gallery).toContain('padding: var(--calendar-pad-y) var(--calendar-pad-x);')
    expect(projects).toContain('padding: var(--calendar-pad-y) var(--calendar-pad-x);')
  })

  it('按周数计算的高度完全一致：移动端 5 周 194px / 6 周 222px，桌面 5 周 234px / 6 周 268px', () => {
    for (const desktop of [false, true]) {
      for (const weeks of [5, 6]) {
        expect(calendarHeight(gallery, desktop, weeks)).toBe(calendarHeight(projects, desktop, weeks))
      }
    }
    expect(calendarHeight(gallery, false, 5)).toBe(194)
    expect(calendarHeight(gallery, false, 6)).toBe(222)
    expect(calendarHeight(gallery, true, 5)).toBe(234)
    expect(calendarHeight(gallery, true, 6)).toBe(268)
  })

  it('字号与星期行同步到拍摄策划的紧凑档，同时保留目标环和图片数量徽标', () => {
    const shared = [
      '.project-calendar-week { display: grid; flex: 0 0 var(--calendar-week);',
      '.project-calendar-day-head strong { color: var(--ink); font-size: 10.5px;',
      '.project-calendar-lunar { overflow: hidden;',
      '.project-calendar-day-count { display: inline-flex;',
    ]
    for (const snippet of shared) expect(projects, `拍摄策划基线缺失：${snippet}`).toContain(snippet)
    expect(gallery).toContain('.calendar-search-week { display: grid; flex: 0 0 var(--calendar-week);')
    expect(gallery).toContain('.calendar-search-day-head strong { color: var(--ink); font-size: 10.5px;')
    expect(gallery).toContain('.calendar-search-lunar { overflow: hidden; max-width: 100%; color: var(--muted); font-size: 7px;')
    expect(gallery).toMatch(/\.calendar-search-day-count \{[^}]*font-size: 8px;/)
    expect(gallery).not.toContain('.calendar-search-day.has-goal-progress::after')
    expect(gallery).not.toContain('dayGoalStyle')
    expect(gallery).toContain('.calendar-goal-trigger')
    expect(gallery).toContain('.calendar-search-day-count')
    // 旧的 361～420 字号特例已移除，所有手机宽度直接沿用拍摄策划的紧凑尺寸。
    expect(gallery).not.toContain('@media (max-width: 420px)')
    expect(gallery).not.toContain('height: 272px;')
    expect(gallery).not.toContain('height: 348px;')
  })
})
