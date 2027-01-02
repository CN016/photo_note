import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GALLERY_COLUMNS,
  GALLERY_COLUMN_STEPS,
  GALLERY_GRID_GAP,
  GALLERY_MOBILE_GRID_GAP,
  GALLERY_THUMBNAIL_RADIUS,
  galleryClickZoomTarget,
  galleryFocusRowOrder,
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

  it('密集档展开时只移动目标图片到中间行第三列，其他图片保持相对顺序且不改动原列表', () => {
    const items = Array.from({ length: 47 }, (_, index) => ({ business_id: `img-${index}` }))
    const original = items.map(item => item.business_id)
    const others = original.slice(1)
    // 列表首尾的目标被移到上下各留四行的中间位置，展开后不会因滚动到边界而贴顶或贴底。
    const fromFirstRow = galleryFocusRowOrder(items, 'img-0')
    expect(fromFirstRow.findIndex(item => item.business_id === 'img-0')).toBe(22)
    expect(fromFirstRow.findIndex(item => item.business_id === 'img-0') % 5).toBe(2)
    expect(fromFirstRow.map(item => item.business_id).filter(id => id !== 'img-0')).toEqual(others)
    const fromLastRow = galleryFocusRowOrder(items, 'img-46')
    expect(fromLastRow.findIndex(item => item.business_id === 'img-46')).toBe(27)
    expect(fromLastRow.findIndex(item => item.business_id === 'img-46') % 5).toBe(2)
    // 已在可行范围内的目标只做行内移动，不改变其所在行；位于第三列时顺序不变。
    const fromFourthRow = galleryFocusRowOrder(items, 'img-24')
    expect(fromFourthRow.findIndex(item => item.business_id === 'img-24')).toBe(22)
    expect(galleryFocusRowOrder(items, 'img-22').map(item => item.business_id)).toEqual(original)
    expect(items.map(item => item.business_id)).toEqual(original)
    // 只有两行时没有可均分的上下文，末尾残行借用上一行；目标仍落在第三列。
    const sixItems = items.slice(0, 6)
    expect(galleryFocusRowOrder(sixItems, 'img-5').findIndex(item => item.business_id === 'img-5')).toBe(2)
    // 三行列表使用中间一行，目标仍位于第三列。
    const twelveItems = items.slice(0, 12)
    expect(galleryFocusRowOrder(twelveItems, 'img-0').findIndex(item => item.business_id === 'img-0')).toBe(7)
    // 总图片不足三张时不存在完整的中间列，保留真实顺序。
    const tooFew = items.slice(0, 2)
    expect(galleryFocusRowOrder(tooFew, 'img-1').map(item => item.business_id)).toEqual(['img-0', 'img-1'])
  })

  it('细列点击按规则分支：目标图片放到第三列并按整行居中，普通列直接打开，且不再出现旧焦点行蓝条', () => {
    const page = source('./GalleryPage.vue')
    const click = sliceBetween(page, 'function handleGalleryImageClick(', 'async function openDetail(')
    expect(click).toContain('const targetColumns = galleryClickZoomTarget(gridColumns.value)')
    expect(click).toContain('void zoomOutAroundImage(item, targetColumns)')
    expect(click).toContain('void openDetail(event, item)')
    expect(click).not.toContain('denseGridClickPending')
    expect(click).not.toContain('focusedRowStart')
    const zoom = sliceBetween(page, 'async function zoomOutAroundImage(', 'async function openDetail(')
    expect(zoom).toContain('gridColumns.value = targetColumns')
    expect(zoom).toContain('gridZoom.value = gridBaseColumns / targetColumns')
    expect(zoom).toContain('focusedImageID.value = item.business_id')
    expect(zoom).toContain('window.setTimeout(resolve, 300)')
    expect(zoom).toContain('Math.floor(targetIndex / targetColumns) * targetColumns')
    expect(zoom).toContain('const layoutTop = (element: HTMLElement): number =>')
    expect(zoom).toContain('top: Math.min(...rowCards.map(row => layoutTop(row)))')
    expect(zoom).toContain('bottom: Math.max(...rowCards.map(row => layoutTop(row) + row.offsetHeight))')
    expect(zoom).toContain('const neededScroll = (row.top + row.bottom) / 2 - window.innerHeight / 2')
    expect(zoom).toContain("alignGalleryFocusRow(itemID, targetColumns, 'smooth')")
    expect(zoom).toContain('waitForGalleryFocusScroll(targetTop, itemID, targetColumns)')
    expect(zoom).toContain('focusSpacerBottom.value = Math.ceil(neededScroll - maxScroll)')
    expect(zoom).toContain('window.scrollTo({ top, behavior })')
    expect(page).toContain("window.matchMedia('(prefers-reduced-motion: reduce)')")
    expect(zoom).toContain('classList.add(\'is-focus-jump\')')
    expect(page).toContain("'is-focus-jump': focusedImageID !== ''")
    expect(page).toContain('.inspiration-grid.is-focus-jump .gallery-grid-move { transition: none !important; }')
    expect(page).toContain('.inspiration-card.is-focus-reveal { animation: gallery-focus-reveal')
    expect(page).toContain('@keyframes gallery-focus-reveal')
    expect(zoom).toContain('startGalleryFocusGhost(itemID, sourceRect, sourceSrc)')
    expect(page).toContain('function startGalleryFocusGhost(')
    expect(page).toContain('animation.finished.then(')
    expect(page).toContain('.inspiration-card.is-focus-ghost-source { visibility: hidden !important; }')
    expect(page).toContain('const displayedItems = computed(() => focusedImageID.value')
    expect(page).toContain('? galleryFocusRowOrder(items.value, focusedImageID.value)')
    expect(page).toContain('v-for="(item, index) in displayedItems"')
    expect(page).toContain('paddingTop: `${focusSpacerTop}px`, paddingBottom: `${focusSpacerBottom}px`')
    expect(page).toContain("watch(() => items.value.length, () => {")
    expect(page).toContain('scheduleGalleryFocusRecenter()')
    expect(page).not.toContain('is-zoom-focus')
    expect(page).not.toContain('focusedRowStart')
    expect(page).not.toContain('denseGridClickPending')
    expect(page).not.toContain('gridFocusFrame')
  })

  it('管理勾选圆圈随缩略图尺寸缩放，图库大图格监听尺寸以判断是否换用原图', () => {
    const page = source('./GalleryPage.vue')
    const thumbnail = source('../components/InspirationThumbnail.vue')
    expect(page).toContain("'is-manage-mode': manageMode")
    expect(page).toContain('.inspiration-card.is-manage-mode { container-type: inline-size; }')
    expect(page).toContain('width: clamp(3px, 28cqw, 23px)')
    expect(page).toContain('height: clamp(3px, 28cqw, 23px)')
    expect(page).toContain('.manage-selection-indicator .el-icon { font-size: clamp(2px, 15cqw, 14px); }')
    expect(page).toContain('outline: clamp(.5px, 2.6cqw, 2px) solid var(--accent)')
    expect(thumbnail).toContain('if (element.value && (props.showAnchors || props.adaptiveResolution)) {')
  })

  it('清除筛选入口在缩放离开五列时显示，并把列数恢复为五列', () => {
    const page = source('./GalleryPage.vue')
    const reset = sliceBetween(page, 'function resetFilters()', 'let searchResultScrollTimer')
    expect(reset).toContain('libraryFilters.value = {}')
    expect(reset).toContain('gallerySearch.value = createGallerySearchState()')
    expect(reset).toContain('sort.value = \'created_desc\'')
    expect(reset).toContain('gridColumns.value = DEFAULT_GALLERY_COLUMNS')
    expect(reset).toContain('gridZoom.value = 1')
    expect(reset).toContain('clearGalleryFocus()')
    expect(page).toContain('focusedImageID.value = \'\'')
    expect(page).toContain('focusSpacerTop.value = 0')
    expect(page).toContain('focusSpacerBottom.value = 0')
    expect(page).toContain("const resetAvailable = computed(() => filtersActive.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS || focusedImageID.value !== '')")
    expect(page).toContain(':show-clear="resetAvailable"')
  })

  it('进入详情再返回时保留中心目标与置中状态，只有手动重置、筛选、缩放或目标失效才恢复真实顺序', () => {
    const page = source('./GalleryPage.vue')
    const suspend = sliceBetween(page, 'function suspendGalleryFocus()', 'function clearGalleryFocus()')
    expect(suspend).toContain('cancelGalleryFocusGhost()')
    expect(suspend).toContain('focusRecenterVersion += 1')
    expect(suspend).toContain('galleryFocusScrollVersion += 1')
    expect(suspend).not.toContain("focusedImageID.value = ''")
    expect(suspend).not.toContain('focusSpacerTop.value = 0')
    expect(suspend).not.toContain('focusSpacerBottom.value = 0')
    const clear = sliceBetween(page, 'function clearGalleryFocus()', 'function syncGalleryFocusTargetOnReturn(')
    expect(clear).toContain('suspendGalleryFocus()')
    expect(clear).toContain("focusedImageID.value = ''")
    expect(clear).toContain('focusSpacerTop.value = 0')
    expect(clear).toContain('focusSpacerBottom.value = 0')
    const deactivated = sliceBetween(page, 'onDeactivated(() => {', 'onActivated(() => {')
    expect(deactivated).toContain('suspendGalleryFocus()')
    expect(deactivated).not.toContain('clearGalleryFocus()')
    const unmount = sliceBetween(page, 'onBeforeUnmount(() => {', '</script>')
    expect(unmount).toContain('suspendGalleryFocus()')
    // 返回图库时同步当前详情图片；仍在同一张时无需重新排序或滚动。
    expect(page).toContain('if (syncGalleryFocusTargetOnReturn(openedImageID)) scheduleGalleryFocusRecenter()')
    const sync = sliceBetween(page, 'function syncGalleryFocusTargetOnReturn(', 'const gridNavTop')
    expect(sync).toContain("if (currentID && currentID !== focusedImageID.value && items.value.some(item => item.business_id === currentID))")
    expect(sync).toContain('focusedImageID.value = currentID')
    expect(sync).toContain('if (!items.value.some(item => item.business_id === focusedImageID.value)) clearGalleryFocus()')
    expect(sync).not.toContain('focusSpacerTop.value = 0')
    expect(sync).not.toContain('gridColumns.value =')
    expect(page).toContain('if (focusedImageID.value === id) clearGalleryFocus()')
    // 置中也视为可重置状态，重置按钮在五列焦点态仍可见。
    expect(page).toContain("const resetAvailable = computed(() => filtersActive.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS || focusedImageID.value !== '')")
    // 调度必须只在图库激活时执行，详情页可见期间不能对后台列表滚动或重排。
    expect(page).toContain('if (!itemID || !active.value || targetColumns !== DEFAULT_GALLERY_COLUMNS) return')
    // 手动重置、首次焦点跳转、手动缩放与首屏刷新仍退出焦点。
    const zoom = sliceBetween(page, 'async function zoomOutAroundImage(', 'async function openDetail(')
    expect(zoom).toContain('clearGalleryFocus()')
    const reset = sliceBetween(page, 'function resetFilters()', 'let searchResultScrollTimer')
    expect(reset).toContain('clearGalleryFocus()')
    expect(page).toContain('if (nextPage === 1) clearGalleryFocus()')
    const changeZoom = sliceBetween(page, 'function changeGridZoom(', '/** 计算图库两指间距')
    expect(changeZoom).toContain('clearGalleryFocus()')
  })

  it('保留双指缩放、普通单击与管理模式勾选路径', () => {
    const page = source('./GalleryPage.vue')
    expect(page).toContain('function galleryTouchStart(event: TouchEvent)')
    expect(page).toContain('function galleryTouchMove(event: TouchEvent)')
    expect(page).toContain('function changeGridZoom(next: number)')
    const changeZoom = sliceBetween(page, 'function changeGridZoom(', '/** 计算图库两指间距')
    expect(changeZoom).toContain('clearGalleryFocus()')
    expect(page).toContain('if (manageMode.value) {')
    expect(page).toContain('toggleManagedImage(item.business_id)')
  })
})
