import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GALLERY_COLUMNS,
  GALLERY_COLUMN_STEPS,
  GALLERY_GRID_GAP,
  GALLERY_MOBILE_GRID_GAP,
  GALLERY_THUMBNAIL_RADIUS,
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
    expect(nearestGalleryColumnCount(4.4)).toBe(4)
    expect(nearestGalleryColumnCount(7.6)).toBe(10)
    expect(nearestGalleryColumnCount(0)).toBe(5)
    expect(nearestGalleryColumnCount(Number.NaN)).toBe(5)
    expect(GALLERY_COLUMN_STEPS).toContain(5)
  })

  it('双指缩放到细列后，单击任意图片直接打开详情，不先收敛列数或要求二次点击', () => {
    const page = source('./GalleryPage.vue')
    const click = sliceBetween(page, 'function handleGalleryImageClick(', '/** 点击只复用列表已发起的后台任务')
    expect(click).toContain('void openDetail(event, item)')
    expect(click).not.toContain('gridColumns.value')
    expect(click).not.toContain('gridZoom.value')
    expect(click).not.toContain('denseGridClickPending')
    expect(click).not.toContain('focusedRowStart')
    expect(click).not.toContain('scrollIntoView')
    expect(page).not.toContain('is-zoom-focus')
    expect(page).not.toContain('focusedRowStart')
    expect(page).not.toContain('denseGridClickPending')
    expect(page).not.toContain('gridFocusFrame')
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
