import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PROJECT_SCRIPT_LAYOUT,
  PROJECT_SCRIPT_LAYOUTS,
  clampProjectScriptPage,
  nextProjectScriptLayoutForPinch,
  projectScriptPageAfterSwipe,
  projectScriptPageCount,
  projectScriptPageForFirstItem,
  projectScriptPageItems,
} from './projectScriptLayout'

describe('策划脚本模块矩阵与翻页', () => {
  it('页面矩阵仅有 1x2、2x2、3x3 三档，默认为 1x2 每页两张', () => {
    expect(PROJECT_SCRIPT_LAYOUTS.map(item => item.key)).toEqual(['1x2', '2x2', '3x3'])
    expect(PROJECT_SCRIPT_LAYOUTS.map(item => [item.columns, item.rows, item.perPage])).toEqual([[1, 2, 2], [2, 2, 4], [3, 3, 9]])
    expect(DEFAULT_PROJECT_SCRIPT_LAYOUT).toBe(0)
  })

  it('按矩阵切页、页码收敛且没有图片时保留一个空页', () => {
    const items = ['a', 'b', 'c', 'd', 'e']
    expect(projectScriptPageCount(0, 0)).toBe(1)
    expect(projectScriptPageCount(5, 0)).toBe(3)
    expect(projectScriptPageCount(5, 1)).toBe(2)
    expect(projectScriptPageItems(items, 1, 0)).toEqual(['c', 'd'])
    expect(projectScriptPageItems(items, 1, 1)).toEqual(['e'])
    expect(projectScriptPageItems(items, 9, 2)).toEqual([])
    expect(clampProjectScriptPage(-3, 5, 0)).toBe(0)
    expect(clampProjectScriptPage(99, 5, 0)).toBe(2)
    expect(clampProjectScriptPage(Number.NaN, 5, 0)).toBe(0)
  })

  it('切换矩阵时保留当前页第一张图片所在页', () => {
    expect(projectScriptPageForFirstItem(0, 1)).toBe(0)
    expect(projectScriptPageForFirstItem(2, 1)).toBe(0)
    expect(projectScriptPageForFirstItem(4, 1)).toBe(1)
    expect(projectScriptPageForFirstItem(4, 2)).toBe(0)
    expect(projectScriptPageForFirstItem(9, 2)).toBe(1)
  })

  it('捏合放大减少展示数量，缩小增加展示数量，每次最多跨一档', () => {
    expect(nextProjectScriptLayoutForPinch(0, 1.3)).toBe(0)
    expect(nextProjectScriptLayoutForPinch(1, 1.3)).toBe(0)
    expect(nextProjectScriptLayoutForPinch(2, 1.3)).toBe(1)
    expect(nextProjectScriptLayoutForPinch(0, 0.7)).toBe(1)
    expect(nextProjectScriptLayoutForPinch(1, 0.7)).toBe(2)
    expect(nextProjectScriptLayoutForPinch(2, 0.7)).toBe(2)
    expect(nextProjectScriptLayoutForPinch(1, 1)).toBe(1)
    expect(nextProjectScriptLayoutForPinch(1, Number.NaN)).toBe(1)
    expect(nextProjectScriptLayoutForPinch(2, 1.09)).toBe(1)
    expect(nextProjectScriptLayoutForPinch(0, 0.91)).toBe(1)
  })

  it('左右滑动按距离或快速轻扫翻到相邻页，不越过首尾', () => {
    // 400px 宽度阈值 32px；轻扫只需 8px 且速度达到 0.18px/ms。
    expect(projectScriptPageAfterSwipe(0, 3, -90, 400)).toBe(1)
    expect(projectScriptPageAfterSwipe(1, 3, 90, 400)).toBe(0)
    expect(projectScriptPageAfterSwipe(1, 3, -20, 400)).toBe(1)
    expect(projectScriptPageAfterSwipe(1, 3, -20, 400, -0.8)).toBe(2)
    expect(projectScriptPageAfterSwipe(0, 3, -32, 400)).toBe(1)
    expect(projectScriptPageAfterSwipe(0, 3, -31, 400)).toBe(0)
    expect(projectScriptPageAfterSwipe(0, 3, -8, 400, -0.18)).toBe(1)
    expect(projectScriptPageAfterSwipe(0, 3, -8, 400, -0.17)).toBe(0)
    expect(projectScriptPageAfterSwipe(0, 3, -20, 400, -0.05)).toBe(0)
    expect(projectScriptPageAfterSwipe(0, 3, 90, 400)).toBe(0)
    expect(projectScriptPageAfterSwipe(2, 3, -90, 400)).toBe(2)
    expect(projectScriptPageAfterSwipe(0, 1, -300, 400)).toBe(0)
    expect(projectScriptPageAfterSwipe(1, 3, -400, 400)).toBe(2)
  })
})
