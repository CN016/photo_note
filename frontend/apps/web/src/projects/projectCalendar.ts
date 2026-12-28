/**
 * 策划列表顶部拍摄日历的纯函数：拍摄日归并、每日计数、状态计数与本地筛选。
 *
 * 数据口径：策划的拍摄日取 shooting.start_at 按北京时间（Asia/Shanghai）归属的自然日；
 * 缺少开始时间、为空字符串或时间无法解析的策划不进入日历、不参与按日筛选，
 * 但没有日期筛选时仍保留在列表中。
 * 后端 /projects 不支持按拍摄日过滤，且单页最多 100 条，因此页面按搜索词全量拉取后
 * 在本地用这些函数做计数、状态/日期筛选和分页；这样翻页、切换状态或日期都不再请求接口，
 * 日历每日数量也只受搜索词影响，不受当前状态筛选与日期筛选影响。
 */
import type { ProjectShotStatus, ProjectShotStatusCounts, ProjectSummary } from '../api/types'
import { galleryChinaDay } from '../galleryCalendar'

/** /projects 单页上限为 100；全量拉取固定使用该页大小，避免依赖服务端默认分页。 */
export const PROJECT_LOAD_PAGE_SIZE = 100

/**
 * 全量拉取的最大页数（20 页 = 2000 条策划）。
 * 超过上限后停止翻页，只使用已加载数据并在页面提示用搜索缩小范围，
 * 避免服务端 total 异常或数据量过大时无限请求。
 */
export const PROJECT_LOAD_MAX_PAGES = 20

/** 返回策划的拍摄日（北京时间 YYYY-MM-DD）；无开始时间、空字符串或无效时间返回空字符串。 */
export function projectShootingDay(project: Pick<ProjectSummary, 'shooting'>): string {
  const startAt = project.shooting?.start_at
  if (typeof startAt !== 'string' || !startAt.trim()) return ''
  const date = new Date(startAt)
  if (Number.isNaN(date.getTime())) return ''
  return galleryChinaDay(date)
}

/** 按拍摄日统计策划数量，供日历每日胶囊展示；不受状态筛选与日期筛选影响。 */
export function projectCalendarCounts(projects: readonly ProjectSummary[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const project of projects) {
    const day = projectShootingDay(project)
    if (day) counts[day] = (counts[day] ?? 0) + 1
  }
  return counts
}

/** 按拍摄完成三态统计全部已加载策划数量，供状态筛选按钮的读屏计数使用。 */
export function projectShotStatusCounts(projects: readonly ProjectSummary[]): ProjectShotStatusCounts {
  const counts: ProjectShotStatusCounts = { unfinished: 0, in_progress: 0, completed: 0 }
  for (const project of projects) {
    // 运行时兼容未知状态值：只统计三种已知状态，避免异常数据污染计数。
    if (project.shot_status in counts) counts[project.shot_status] += 1
  }
  return counts
}

/**
 * 按拍摄状态与拍摄日（AND）筛选列表；两个条件都为空时返回全部策划。
 * 日期筛选只匹配拍摄日等于所选日期的策划，因此无拍摄开始时间的策划不会出现在按日结果中。
 */
export function filterProjects(
  projects: readonly ProjectSummary[],
  filters: { status: ProjectShotStatus | ''; day: string },
): ProjectSummary[] {
  return projects.filter(project => {
    if (filters.status && project.shot_status !== filters.status) return false
    if (filters.day && projectShootingDay(project) !== filters.day) return false
    return true
  })
}

/** 以当前 locale 将日期键（YYYY-MM-DD）格式化为本地化年月日，供已选日期胶囊与清除按钮文案使用。 */
export function formatProjectDay(day: string, locale: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${day}T00:00:00Z`))
}
