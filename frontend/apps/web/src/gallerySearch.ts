import type { InspirationLibraryFilters } from './api/types'

/** 灵感库的非文本检索条件；文本搜索与日历检索常驻，始终与其他条件以 AND 组合。 */
export type GallerySearchKind = 'color' | 'tags' | 'people'
export type GalleryPeopleMode = 'present' | 'absent' | 'exact' | 'range'
export type GalleryPeoplePreset = 'absent' | '1' | '2' | '3' | '4' | '5' | '6' | 'many'
export type GalleryTagSource = 'all' | 'manual' | 'ai'
export type GallerySort = 'created_desc' | 'created_asc' | 'updated_desc' | 'color_match'

export interface GallerySearchState {
  /** null 表示未启用色系/标签/人数条件，只使用常驻文本搜索与日历。 */
  kind: GallerySearchKind | null
  query: string
  color: string
  tagIds: string[]
  tagMatch: 'any' | 'all'
  tagSource: GalleryTagSource
  peopleMode: GalleryPeopleMode
  peopleMin: number
  peopleMax: number
}

export interface InspirationRequestOptions extends InspirationLibraryFilters {
  q?: string
  tagIds?: string[]
  tagMatch?: 'any' | 'all'
  sort?: GallerySort
}

/** 日期筛选只区分单日与范围；只有起止相同且非空时才是明确选中的一天。 */
export type GalleryDateFilter = '' | 'day' | 'range'
/** 空结果提示的最小分类；日期与其他筛选并存时必须表达为“日期内无匹配”，不能误称当天一定没有存图。 */
export type GalleryEmptyReason = 'date' | 'dateRange' | 'dateFiltered' | 'query' | 'color' | 'tags' | 'people' | 'project' | 'filtered'

export interface GalleryFilterSummary {
  date: GalleryDateFilter
  query: boolean
  color: boolean
  tags: boolean
  people: boolean
  project: boolean
  other: boolean
  /** 按筛选维度计数，文本与某个非文本条件同时存在时计为两个维度。 */
  count: number
  active: boolean
}

/** 返回新的默认值；文本搜索默认空白，非文本条件从 null 开始。 */
export function createGallerySearchState(kind: GallerySearchKind | null = null): GallerySearchState {
  return {
    kind,
    query: '',
    color: '',
    tagIds: [],
    tagMatch: 'any',
    tagSource: 'all',
    peopleMode: 'exact',
    peopleMin: 1,
    peopleMax: 1,
  }
}

/** 拍摄策划标签跳转只接受逗号分隔的合法标签 UUID，忽略重复和非法值。 */
export function galleryTagIDsFromQuery(value: unknown): string[] {
  if (typeof value !== 'string' || !value.trim()) return []
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  return [...new Set(value.split(',').map(part => part.trim()).filter(part => pattern.test(part)))]
}

/** 把历史快照或未知输入收窄为当前支持的非文本条件；旧的 text 条件由常驻搜索框接管。 */
export function gallerySearchKind(value: unknown): GallerySearchKind | null {
  return value === 'color' || value === 'tags' || value === 'people' ? value : null
}

/** 切换条件时只清空上一种非文本条件的输入，常驻文本搜索与日历/项目条件保持不变。 */
export function switchGallerySearchKind(current: GallerySearchState, kind: GallerySearchKind | null): GallerySearchState {
  if (current.kind === kind) return current
  return { ...createGallerySearchState(kind), query: current.query }
}

/** 快捷人数把“多人”映射为 6 人及以上，其余按钮使用无人或精确人数条件。 */
export function applyGalleryPeoplePreset(current: GallerySearchState, preset: GalleryPeoplePreset): GallerySearchState {
  if (preset === 'absent') return { ...current, peopleMode: 'absent', peopleMin: 0, peopleMax: 0 }
  if (preset === 'many') return { ...current, peopleMode: 'range', peopleMin: 6, peopleMax: 100000 }
  const count = Number(preset)
  return { ...current, peopleMode: 'exact', peopleMin: count, peopleMax: count }
}

/** 识别当前状态对应的快捷人数按钮；高级条件不强行映射到快捷按钮。 */
export function galleryPeoplePreset(state: GallerySearchState): GalleryPeoplePreset | '' {
  if (state.peopleMode === 'absent') return 'absent'
  if (state.peopleMode === 'exact' && state.peopleMin >= 1 && state.peopleMin <= 6) return String(state.peopleMin) as GalleryPeoplePreset
  if (state.peopleMode === 'range' && Math.min(state.peopleMin, state.peopleMax) === 6 && Math.max(state.peopleMin, state.peopleMax) === 100000) return 'many'
  return ''
}

/** 当前选中的非文本条件是否已有可提交值；用于页签提示点，避免把常驻文本误显示为条件已选。 */
export function galleryConditionHasValue(state: GallerySearchState): boolean {
  if (state.kind === 'color') return /^#[0-9a-f]{6}$/i.test(state.color)
  if (state.kind === 'tags') return state.tagIds.length > 0
  if (state.kind === 'people') return Boolean(state.peopleMode)
  return false
}

/** 文本搜索与非文本条件可同时存在；任一维度有值即视为已筛选。 */
export function gallerySearchHasValue(state: GallerySearchState): boolean {
  return Boolean(state.query.trim()) || galleryConditionHasValue(state)
}

/**
 * 归纳灵感库实际提交的筛选维度，供清除入口与空结果文案共用同一份判断。
 * 日期与项目来自常驻日历/底部工具，其余条件来自搜索面板；只有真实会提交的值才计入。
 */
export function galleryFilterSummary(state: GallerySearchState, filters: InspirationLibraryFilters = {}): GalleryFilterSummary {
  const date: GalleryDateFilter = filters.date_from || filters.date_to
    ? filters.date_from && filters.date_from === filters.date_to ? 'day' : 'range'
    : ''
  const query = Boolean(state.query.trim())
  const color = state.kind === 'color' && /^#[0-9a-f]{6}$/i.test(state.color)
  const tags = state.kind === 'tags' && state.tagIds.length > 0
  const people = state.kind === 'people'
  const project = Boolean(filters.project)
  const other = Object.entries(filters).some(([key, value]) => !['date_from', 'date_to', 'project'].includes(key) && Boolean(value))
  const count = [date, query, color, tags, people, project, other].filter(Boolean).length
  return { date, query, color, tags, people, project, other, count, active: count > 0 }
}

/** 将已生效的筛选映射为空结果文案；多个条件并存时只承诺“无符合条件结果”，不误判数据为空。 */
export function galleryEmptyReason(summary: GalleryFilterSummary): GalleryEmptyReason | null {
  if (!summary.active) return null
  const nonDateCount = summary.count - (summary.date ? 1 : 0)
  if (summary.date) {
    if (nonDateCount > 0) return 'dateFiltered'
    return summary.date === 'day' ? 'date' : 'dateRange'
  }
  if (summary.count > 1) return 'filtered'
  if (summary.query) return 'query'
  if (summary.color) return 'color'
  if (summary.tags) return 'tags'
  if (summary.people) return 'people'
  if (summary.project) return 'project'
  return 'filtered'
}

/** 把常驻文本、所选条件与日历/项目过滤合并为同一组 AND 请求参数。 */
export function inspirationRequestOptions(
  state: GallerySearchState,
  sort: Exclude<GallerySort, 'color_match'>,
  filters: InspirationLibraryFilters = {},
): InspirationRequestOptions {
  const options: InspirationRequestOptions = { ...filters, sort }
  if (state.query.trim()) options.q = state.query.trim()
  if (state.kind === 'color') {
    if (/^#[0-9a-f]{6}$/i.test(state.color)) {
      options.color = state.color
      options.sort = 'color_match'
    }
    return options
  }
  if (state.kind === 'tags') {
    if (state.tagIds.length) {
      options.tagIds = [...state.tagIds]
      options.tagMatch = state.tagMatch
      if (state.tagSource !== 'all') options.tag_source = state.tagSource
    }
    return options
  }
  if (state.kind === 'people') {
    options.people_mode = state.peopleMode
    if (state.peopleMode === 'exact') options.people_min = state.peopleMin
    if (state.peopleMode === 'range') {
      options.people_min = Math.min(state.peopleMin, state.peopleMax)
      options.people_max = Math.max(state.peopleMin, state.peopleMax)
    }
  }
  return options
}
