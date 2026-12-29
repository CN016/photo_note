import { describe, expect, it } from 'vitest'
import type { ProjectShotStatus, ProjectSummary } from '../api/types'
import {
  PROJECT_LOAD_MAX_PAGES,
  PROJECT_LOAD_PAGE_SIZE,
  filterProjects,
  formatProjectDay,
  projectCalendarCounts,
  projectShootingDay,
  projectShotStatusCounts,
} from './projectCalendar'

/** 构造列表测试用的策划摘要；默认无拍摄开始时间，便于显式覆盖空值分支。 */
function project(
  id: string,
  options: { status?: ProjectShotStatus; startAt?: string | null } = {},
): ProjectSummary {
  return {
    status: 'unfinished',
    shot_override: false,
    shot_status: options.status ?? 'unfinished',
    shot_done: 0,
    shot_total: 0,
    shooting: {
      start_at: options.startAt ?? null,
      end_at: null,
      location: '',
      person: '',
      kind: '',
      content: '',
      location_lat: null,
      location_lng: null,
    },
    default_read_only: false,
    business_id: id,
    title: id,
    cover_emoji: '',
    cover_image_key: '',
    cover_file_name: '',
    revision: 1,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  }
}

const ids = (list: readonly ProjectSummary[]) => list.map(item => item.business_id)

/** 锁定策划拍摄日历的日期口径、计数与本地筛选（搜索由页面全量拉取负责，不在这里过滤）。 */
describe('策划拍摄日历纯函数', () => {
  it('全量拉取固定 100 条/页、最多 20 页（2000 条）', () => {
    expect(PROJECT_LOAD_PAGE_SIZE).toBe(100)
    expect(PROJECT_LOAD_MAX_PAGES).toBe(20)
    expect(PROJECT_LOAD_MAX_PAGES * PROJECT_LOAD_PAGE_SIZE).toBe(2000)
  })

  it('拍摄日按北京时间归属自然日，跨 UTC 日界与跨年都不偏移', () => {
    // 2026-12-27 16:30 UTC = 2026-12-28 00:30 北京时间。
    expect(projectShootingDay(project('cross-day', { startAt: '2026-12-27T16:30:00Z' }))).toBe('2026-12-28')
    expect(projectShootingDay(project('late-day', { startAt: '2026-12-27T15:59:59Z' }))).toBe('2026-12-27')
    expect(projectShootingDay(project('with-offset', { startAt: '2026-12-28T00:30:00+08:00' }))).toBe('2026-12-28')
    expect(projectShootingDay(project('new-year', { startAt: '2026-12-31T16:00:00Z' }))).toBe('2027-01-01')
    expect(projectShootingDay(project('date-only', { startAt: '2026-12-28' }))).toBe('2026-12-28')
  })

  it('无拍摄时间、空字符串、空白或无法解析的时间返回空字符串', () => {
    for (const startAt of [null, '', '   ', 'not-a-date']) {
      expect(projectShootingDay(project('x', { startAt })), JSON.stringify(startAt)).toBe('')
    }
    // 兼容旧数据缺少 shooting/start_at 字段的情况，不抛错。
    expect(projectShootingDay({} as Pick<ProjectSummary, 'shooting'>)).toBe('')
    expect(projectShootingDay({ shooting: { start_at: undefined } } as unknown as Pick<ProjectSummary, 'shooting'>)).toBe('')
  })

  it('日历每日数量按北京时间拍摄日聚合，排除无拍摄日/无效时间的策划', () => {
    const projects = [
      project('a', { startAt: '2026-12-27T16:30:00Z' }), // 北京时间 12-28 00:30
      project('b', { startAt: '2026-12-28T01:00:00Z' }), // 北京时间 12-28 09:00
      project('c', { startAt: '2026-12-28T15:59:59Z' }), // 北京时间 12-28 23:59
      project('d', { startAt: '2026-12-29T02:00:00Z' }), // 北京时间 12-29 10:00
      project('e'),
      project('f', { startAt: '' }),
      project('g', { startAt: 'bad' }),
    ]
    expect(projectCalendarCounts(projects)).toEqual({ '2026-12-28': 3, '2026-12-29': 1 })
    expect(projectCalendarCounts([])).toEqual({})
  })

  it('状态计数包含全部已加载策划（含无拍摄日），忽略未知状态且只返回三种已知键', () => {
    const projects = [
      project('a', { status: 'unfinished' }),
      project('b', { status: 'in_progress', startAt: '2026-12-28T01:00:00Z' }),
      project('c', { status: 'completed' }),
      project('d', { status: 'completed' }),
      { ...project('unknown'), shot_status: 'archived' as ProjectShotStatus },
    ]
    expect(projectShotStatusCounts(projects)).toEqual({ unfinished: 1, in_progress: 1, completed: 2 })
    expect(Object.keys(projectShotStatusCounts(projects)).sort()).toEqual(['completed', 'in_progress', 'unfinished'])
    expect(projectShotStatusCounts([])).toEqual({ unfinished: 0, in_progress: 0, completed: 0 })
  })

  it('状态与拍摄日筛选按 AND 组合；无日期条件时保留无拍摄日策划，日期条件排除它们', () => {
    const projects = [
      project('a', { status: 'unfinished', startAt: '2026-12-27T16:30:00Z' }), // 北京时间 12-28
      project('b', { status: 'completed', startAt: '2026-12-28T02:00:00Z' }),
      project('c', { status: 'unfinished', startAt: '2026-12-29T01:00:00Z' }),
      project('d', { status: 'unfinished' }),
      project('e', { status: 'completed' }),
    ]
    expect(ids(filterProjects(projects, { status: '', day: '' }))).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(ids(filterProjects(projects, { status: '', day: '2026-12-28' }))).toEqual(['a', 'b'])
    expect(ids(filterProjects(projects, { status: 'unfinished', day: '' }))).toEqual(['a', 'c', 'd'])
    expect(ids(filterProjects(projects, { status: 'unfinished', day: '2026-12-28' }))).toEqual(['a'])
    expect(ids(filterProjects(projects, { status: 'completed', day: '2026-12-28' }))).toEqual(['b'])
    expect(ids(filterProjects(projects, { status: 'unfinished', day: '2026-12-30' }))).toEqual([])
    expect(ids(filterProjects(projects, { status: 'in_progress', day: '' }))).toEqual([])
    expect(ids(filterProjects(projects, { status: '', day: '2026-12-29' }))).toEqual(['c'])
    // 状态与日期都为空的“全部”视图不丢弃任何策划。
    expect(ids(filterProjects([], { status: 'completed', day: '2026-12-28' }))).toEqual([])
  })

  it('formatProjectDay 按 locale 输出年月日；非法日期键原样返回', () => {
    expect(formatProjectDay('2026-12-28', 'zh-CN')).toBe('2026年12月28日')
    expect(formatProjectDay('2026-12-28', 'en-US')).toBe('December 28, 2026')
    // 固定按 UTC 格式化日期键，月底不会因设备时区被减一天。
    expect(formatProjectDay('2026-12-31', 'en-US')).toBe('December 31, 2026')
    expect(formatProjectDay('', 'zh-CN')).toBe('')
    expect(formatProjectDay('2026/12/28', 'en-US')).toBe('2026/12/28')
    expect(formatProjectDay('2026-12-28T00:00:00Z', 'en-US')).toBe('2026-12-28T00:00:00Z')
  })
})
