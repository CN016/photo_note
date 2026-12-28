import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  INSPIRATION_PICKER_RESTORE_KEY,
  restoreInspirationPickerAfterMount,
  saveInspirationPickerRestore,
  takeInspirationPickerRestore,
  type InspirationPickerRestore,
} from './inspirationPickerRestore'

/** 用最小假历史对象验证：快照只附着在当前条目、读取后立即消费且不破坏 router 的 back/current/position 等字段。 */
function fakeHistory(state: Record<string, unknown> | null) {
  return {
    state,
    replaceState(next: Record<string, unknown>) { this.state = next },
  }
}

function snapshot(): InspirationPickerRestore {
  return {
    search: { kind: 'tags', query: '城市', color: '#007AFF', tagIds: ['tag-2'], tagMatch: 'any', tagSource: 'all', peopleMode: 'exact', peopleMin: 1, peopleMax: 1 },
    page: 3,
    addedIds: ['insp-2', 'insp-6'],
    scrollTop: 120,
    context: { replacingIndex: 1 },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('灵感图选择器返回快照', () => {
  it('保存时保留原历史字段，仅追加选择器恢复键', () => {
    const history = fakeHistory({ back: '/projects/project-1', current: '/projects/project-1', position: 2 })
    saveInspirationPickerRestore(snapshot(), history as unknown as History)
    expect(history.state).toMatchObject({ back: '/projects/project-1', current: '/projects/project-1', position: 2 })
    expect((history.state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]).toMatchObject({ page: 3, addedIds: ['insp-2', 'insp-6'], scrollTop: 120, context: { replacingIndex: 1 } })
  })

  it('读取返回快照并立即消费键；其它历史字段保留，第二次读取为空', () => {
    const history = fakeHistory({ back: '/projects/project-1', current: '/projects/project-1', position: 2 })
    saveInspirationPickerRestore(snapshot(), history as unknown as History)
    const rawState = history.state
    const restored = takeInspirationPickerRestore(history as unknown as History)
    expect(restored).toMatchObject({ page: 3, addedIds: ['insp-2', 'insp-6'], scrollTop: 120, context: { replacingIndex: 1 } })
    expect(restored?.search.query).toBe('城市')
    expect(restored?.search.tagIds).toEqual(['tag-2'])
    // 返回的快照与历史状态不共享可变数组，二次保存/修改不会互相影响。
    restored?.search.tagIds.push('tag-9')
    expect((history.state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]).toBeUndefined()
    expect(history.state).toMatchObject({ back: '/projects/project-1', current: '/projects/project-1', position: 2 })
    expect(takeInspirationPickerRestore(history as unknown as History)).toBeNull()
    // 路由框架可能在导航时把旧历史状态重新写回；同一令牌已消费，不得再次恢复选择器。
    history.state = rawState
    expect(takeInspirationPickerRestore(history as unknown as History)).toBeNull()
    expect((history.state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]).toBeUndefined()
  })

  it('缺失、空历史或字段不完整的快照不恢复，也不移除异常键', () => {
    expect(takeInspirationPickerRestore(fakeHistory(null) as unknown as History)).toBeNull()
    expect(takeInspirationPickerRestore(fakeHistory({}) as unknown as History)).toBeNull()
    const invalid = { back: '/projects/project-1', [INSPIRATION_PICKER_RESTORE_KEY]: { page: 0, addedIds: [], scrollTop: -1 } }
    const history = fakeHistory(invalid)
    expect(takeInspirationPickerRestore(history as unknown as History)).toBeNull()
    expect((history.state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]).toBeDefined()
    const badSearch = { back: '/projects/project-1', [INSPIRATION_PICKER_RESTORE_KEY]: { ...snapshot(), search: { query: 1 } } }
    expect(takeInspirationPickerRestore(fakeHistory(badSearch) as unknown as History)).toBeNull()
  })

  it('没有历史状态时不写快照；返回 null 的历史可直接从详情打开而不恢复', () => {
    const missing = fakeHistory(null)
    saveInspirationPickerRestore(snapshot(), missing as unknown as History)
    expect(missing.state).toBeNull()
    expect(takeInspirationPickerRestore(missing as unknown as History)).toBeNull()
  })

  it('挂载后延迟读取：历史状态在页面挂载后的下一个任务才带上快照时仍能恢复，且只回调一次', () => {
    vi.useFakeTimers()
    const history = fakeHistory({ back: '/projects/project-1', current: '/projects/project-1', position: 2 })
    vi.stubGlobal('window', { history, setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) })
    const onRestore = vi.fn()
    restoreInspirationPickerAfterMount(onRestore)
    expect(onRestore).not.toHaveBeenCalled()
    // 模拟页面已挂载但浏览器/路由的历史状态稍后才就绪。
    history.state = { ...(history.state ?? {}), [INSPIRATION_PICKER_RESTORE_KEY]: snapshot() }
    vi.advanceTimersByTime(0)
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(onRestore.mock.calls[0]?.[0]).toMatchObject({ page: 3, addedIds: ['insp-2', 'insp-6'], scrollTop: 120 })
    // 快照已消费，后续重试不会再回调。
    vi.advanceTimersByTime(500)
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect((window.history.state as Record<string, unknown>)[INSPIRATION_PICKER_RESTORE_KEY]).toBeUndefined()
  })

  it('普通进入页面且没有快照时，重试结束后不触发恢复', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { history: fakeHistory({ back: '/projects', current: '/projects/project-1', position: 2 }), setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) })
    const onRestore = vi.fn()
    restoreInspirationPickerAfterMount(onRestore)
    vi.advanceTimersByTime(500)
    expect(onRestore).not.toHaveBeenCalled()
  })
})
