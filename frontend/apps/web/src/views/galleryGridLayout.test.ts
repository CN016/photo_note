import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GALLERY_COLUMNS,
  GALLERY_COLUMN_STEPS,
  GALLERY_GRID_GAP,
  GALLERY_MOBILE_GRID_GAP,
  GALLERY_THUMBNAIL_RADIUS,
  galleryClickZoomTarget,
  nearestGalleryColumnCount,
} from './galleryGridLayout'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

function sliceBetween(text: string, startMarker: string, endMarker: string): string {
  const start = text.indexOf(startMarker)
  expect(start, `缺少 ${startMarker}`).toBeGreaterThan(-1)
  const end = text.indexOf(endMarker, start)
  expect(end, `缺少 ${endMarker}`).toBeGreaterThan(start)
  return text.slice(start, end)
}

describe('图库默认网格', () => {
  it('进入列表默认显示五列并使用小圆角', () => {
    expect(DEFAULT_GALLERY_COLUMNS).toBe(5)
    expect(GALLERY_THUMBNAIL_RADIUS).toBe(3)
    expect(GALLERY_GRID_GAP).toBe(6)
    expect(GALLERY_MOBILE_GRID_GAP).toBe(4)
  })

  it('缩放结果吸附到允许列数档位', () => {
    expect(GALLERY_COLUMN_STEPS).toEqual([1, 2, 3, 4, 5, 10, 20, 30, 40])
    expect(nearestGalleryColumnCount(4.4)).toBe(4)
    expect(nearestGalleryColumnCount(7.6)).toBe(10)
    expect(nearestGalleryColumnCount(0)).toBe(5)
    expect(nearestGalleryColumnCount(Number.NaN)).toBe(5)
    expect(nearestGalleryColumnCount(36)).toBe(40)
  })

  it('1/2/3/4/5/10 列点击直接预览，20/30/40 列点击跳到 5 列（兼容旧 35 列）', () => {
    expect(galleryClickZoomTarget(20)).toBe(5)
    expect(galleryClickZoomTarget(30)).toBe(5)
    expect(galleryClickZoomTarget(35)).toBe(5)
    expect(galleryClickZoomTarget(40)).toBe(5)
    for (const columns of [1, 2, 3, 4, 5, 10]) expect(galleryClickZoomTarget(columns)).toBeNull()
  })

  it('细列点击按规则分支：高级细列展开并居中，普通列直接打开，且不再出现旧焦点行蓝条', () => {
    const page = source('./GalleryPage.vue')
    const click = sliceBetween(page, 'function handleGalleryImageClick(', '/** 点击只复用列表已发起的后台任务')
    expect(click).toContain('const targetColumns = galleryClickZoomTarget(gridColumns.value)')
    expect(click).toContain('void zoomOutAroundImage(item, targetColumns)')
    expect(click).toContain('void openDetail(event, item)')
    expect(click).not.toContain('denseGridClickPending')
    expect(click).not.toContain('focusedRowStart')
    const zoom = sliceBetween(page, 'async function zoomOutAroundImage(', '/** 点击只复用列表已发起的后台任务')
    expect(zoom).toContain('gridColumns.value = targetColumns')
    expect(zoom).toContain('gridZoom.value = gridBaseColumns / targetColumns')
    expect(zoom).toContain('window.setTimeout(resolve, 300)')
    expect(zoom).toContain('const rect = card.getBoundingClientRect()')
    expect(zoom).toContain('window.scrollY + rect.top + rect.height / 2 - window.innerHeight / 2')
    expect(zoom).toContain('window.scrollTo({ top, behavior:')
    expect(page).not.toContain('is-zoom-focus')
    expect(page).not.toContain('focusedRowStart')
    expect(page).not.toContain('denseGridClickPending')
    expect(page).not.toContain('gridFocusFrame')
  })

  it('清除筛选入口在缩放离开五列时显示，并把列数恢复为五列', () => {
    const page = source('./GalleryPage.vue')
    const reset = sliceBetween(page, 'function resetFilters()', 'let searchResultScrollTimer')
    expect(reset).toContain('libraryFilters.value = {}')
    expect(reset).toContain('gallerySearch.value = createGallerySearchState()')
    expect(reset).toContain('sort.value = \'created_desc\'')
    expect(reset).toContain('gridColumns.value = DEFAULT_GALLERY_COLUMNS')
    expect(reset).toContain('gridZoom.value = 1')
    expect(page).toContain('const resetAvailable = computed(() => filtersActive.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS)')
    expect(page).toContain(':show-clear="resetAvailable"')
  })

  it('保留双指缩放、普通单击与管理模式勾选路径', () => {
    const page = source('./GalleryPage.vue')
    expect(page).toContain('function galleryTouchStart(event: TouchEvent)')
    expect(page).toContain('function galleryTouchMove(event: TouchEvent)')
    expect(page).toContain('function changeGridZoom(next: number)')
    expect(page).toContain('if (manageMode.value) {')
    expect(page).toContain('toggleManagedImage(item.business_id)')
  })
})
