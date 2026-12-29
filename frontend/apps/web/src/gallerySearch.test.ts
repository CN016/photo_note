import { describe, expect, it } from 'vitest'
import {
  applyGalleryPeoplePreset,
  createGallerySearchState,
  galleryEmptyReason,
  galleryFilterSummary,
  galleryConditionHasValue,
  galleryPeoplePreset,
  gallerySearchHasValue,
  gallerySearchKind,
  galleryTagIDsFromQuery,
  inspirationRequestOptions,
  switchGallerySearchKind,
} from './gallerySearch'

describe('gallery search criteria', () => {
  it('标签跳转参数只接受合法 UUID 并去重', () => {
    const first = '11111111-1111-4111-8111-111111111111'
    const second = '22222222-2222-4222-8222-222222222222'
    expect(galleryTagIDsFromQuery(`${first}, ${first},bad,${second}`)).toEqual([first, second])
    expect(galleryTagIDsFromQuery('')).toEqual([])
    expect(galleryTagIDsFromQuery(['not-a-string'])).toEqual([])
  })

  it('切换条件只清空上一种搜索输入，常驻文本搜索保持不变', () => {
    const text = { ...createGallerySearchState(), query: '海边' }
    const tags = switchGallerySearchKind(text, 'tags')
    expect(tags.kind).toBe('tags')
    expect(tags.query).toBe('海边')
    expect(tags.tagIds).toEqual([])
    const cleared = switchGallerySearchKind({ ...tags, tagIds: ['tag-a'] }, null)
    expect(cleared.kind).toBeNull()
    expect(cleared.query).toBe('海边')
    expect(cleared.tagIds).toEqual([])
    expect(switchGallerySearchKind(text, null)).toBe(text)
  })

  it('历史快照的 text 条件收窄为空，只保留常驻文本搜索', () => {
    expect(gallerySearchKind('text')).toBeNull()
    expect(gallerySearchKind('color')).toBe('color')
    expect(gallerySearchKind('tags')).toBe('tags')
    expect(gallerySearchKind('people')).toBe('people')
    expect(gallerySearchKind(undefined)).toBeNull()
    expect(gallerySearchKind('unknown')).toBeNull()
  })

  it('常驻文本搜索始终提交 q 并保留独立浏览条件', () => {
    const state = { ...createGallerySearchState(), query: '  日落  ' }
    expect(inspirationRequestOptions(state, 'updated_desc', { project: 'unassigned' })).toMatchObject({
      q: '日落',
      sort: 'updated_desc',
      project: 'unassigned',
    })
  })

  it('文本搜索与标签、日期、项目条件以 AND 方式同时提交', () => {
    const state = {
      ...createGallerySearchState('tags'),
      query: '  日落  ',
      tagIds: ['tag-a', 'tag-b'],
      tagMatch: 'all' as const,
      tagSource: 'ai' as const,
    }
    const options = inspirationRequestOptions(state, 'updated_desc', {
      project: 'unassigned',
      date_from: '2026-12-20',
      date_to: '2026-12-20',
    })
    expect(options).toMatchObject({
      q: '日落',
      tagIds: ['tag-a', 'tag-b'],
      tagMatch: 'all',
      tag_source: 'ai',
      project: 'unassigned',
      date_from: '2026-12-20',
      date_to: '2026-12-20',
      sort: 'updated_desc',
    })
    expect(options.color).toBeUndefined()
    expect(options.people_mode).toBeUndefined()
  })

  it('色系选择固定使用 color_match 且拒绝无效色值；文本搜索不受影响', () => {
    const state = { ...createGallerySearchState('color'), color: '#3a7bd5', query: '海边' }
    expect(inspirationRequestOptions(state, 'created_desc')).toMatchObject({ q: '海边', color: '#3a7bd5', sort: 'color_match' })
    const invalid = { ...state, color: 'blue' }
    expect(galleryConditionHasValue(invalid)).toBe(false)
    const invalidOptions = inspirationRequestOptions(invalid, 'created_desc')
    expect(invalidOptions).toMatchObject({ q: '海边', sort: 'created_desc' })
    expect(invalidOptions.color).toBeUndefined()
  })

  it('标签来源与匹配方式只随标签条件提交，文本搜索仍同时生效', () => {
    const state = {
      ...createGallerySearchState('tags'),
      query: '海边',
      tagIds: ['tag-a', 'tag-b'],
      tagMatch: 'all' as const,
      tagSource: 'ai' as const,
    }
    const options = inspirationRequestOptions(state, 'created_desc')
    expect(options).toMatchObject({
      q: '海边',
      tagIds: ['tag-a', 'tag-b'],
      tagMatch: 'all',
      tag_source: 'ai',
    })
    expect(options.people_mode).toBeUndefined()
  })

  it('人数范围会规范上下界并只提交范围参数，文本搜索仍同时生效', () => {
    const state = { ...createGallerySearchState('people'), query: '人像', peopleMode: 'range' as const, peopleMin: 8, peopleMax: 3 }
    const options = inspirationRequestOptions(state, 'created_desc')
    expect(options).toMatchObject({ q: '人像', people_mode: 'range', people_min: 3, people_max: 8 })
    expect(options.color).toBeUndefined()
  })

  it('快捷人数覆盖无人、1 至 6 人和多人', () => {
    const initial = createGallerySearchState('people')
    expect(applyGalleryPeoplePreset(initial, 'absent')).toMatchObject({ peopleMode: 'absent' })
    expect(applyGalleryPeoplePreset(initial, '4')).toMatchObject({ peopleMode: 'exact', peopleMin: 4, peopleMax: 4 })
    expect(applyGalleryPeoplePreset(initial, 'many')).toMatchObject({ peopleMode: 'range', peopleMin: 6, peopleMax: 100000 })
    expect(galleryPeoplePreset(applyGalleryPeoplePreset(initial, '6'))).toBe('6')
    expect(galleryPeoplePreset(applyGalleryPeoplePreset(initial, 'many'))).toBe('many')
    expect(galleryPeoplePreset({ ...initial, peopleMode: 'present' })).toBe('')
  })

  it('页签提示点只反映非文本条件，整体是否筛选同时考虑常驻文本', () => {
    const queryOnly = { ...createGallerySearchState(), query: '海边' }
    expect(galleryConditionHasValue(queryOnly)).toBe(false)
    expect(gallerySearchHasValue(queryOnly)).toBe(true)
    const tagsOnly = createGallerySearchState('tags')
    expect(galleryConditionHasValue(tagsOnly)).toBe(false)
    expect(gallerySearchHasValue(tagsOnly)).toBe(false)
    expect(galleryConditionHasValue({ ...tagsOnly, tagIds: ['tag-a'] })).toBe(true)
    expect(galleryConditionHasValue({ ...createGallerySearchState('color'), color: '#3a7bd5' })).toBe(true)
    expect(galleryConditionHasValue({ ...createGallerySearchState(), color: '#3a7bd5' })).toBe(false)
    expect(galleryConditionHasValue(createGallerySearchState('people'))).toBe(true)
  })

  it('筛选归纳区分单日、范围、查询、颜色、标签、人数、项目与组合条件', () => {
    const base = createGallerySearchState()
    expect(galleryFilterSummary(base)).toMatchObject({ date: '', count: 0, active: false })
    expect(galleryEmptyReason(galleryFilterSummary(base))).toBeNull()

    const day = galleryFilterSummary(base, { date_from: '2026-12-09', date_to: '2026-12-09' })
    expect(day).toMatchObject({ date: 'day', count: 1, active: true })
    expect(galleryEmptyReason(day)).toBe('date')

    const range = galleryFilterSummary(base, { date_from: '2026-12-01', date_to: '2026-12-09' })
    expect(range.date).toBe('range')
    expect(galleryEmptyReason(range)).toBe('dateRange')

    const dateAndQuery = galleryFilterSummary({ ...base, query: '  海边  ' }, { date_from: '2026-12-09', date_to: '2026-12-09' })
    expect(dateAndQuery).toMatchObject({ date: 'day', query: true, count: 2 })
    expect(galleryEmptyReason(dateAndQuery)).toBe('dateFiltered')

    expect(galleryEmptyReason(galleryFilterSummary({ ...base, query: '海边' }))).toBe('query')
    expect(galleryEmptyReason(galleryFilterSummary({ ...createGallerySearchState('color'), color: '#3a7bd5' }))).toBe('color')
    expect(galleryFilterSummary({ ...createGallerySearchState('color'), color: 'blue' })).toMatchObject({ color: false, active: false })
    expect(galleryEmptyReason(galleryFilterSummary({ ...createGallerySearchState('tags'), tagIds: ['tag-a'] }, { project: 'unassigned' }))).toBe('filtered')
    expect(galleryEmptyReason(galleryFilterSummary({ ...createGallerySearchState('tags'), tagIds: ['tag-a'] }))).toBe('tags')
    expect(galleryEmptyReason(galleryFilterSummary(createGallerySearchState('people')))).toBe('people')
    expect(galleryEmptyReason(galleryFilterSummary(base, { project: 'unassigned' }))).toBe('project')
    expect(galleryEmptyReason(galleryFilterSummary({ ...base, query: '关键词' }, { project: 'unassigned' }))).toBe('filtered')
    expect(galleryEmptyReason(galleryFilterSummary(base, { status: 'completed' }))).toBe('filtered')
  })
})
