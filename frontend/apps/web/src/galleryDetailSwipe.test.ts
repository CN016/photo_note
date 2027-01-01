import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const app = source('./App.vue')
const gallery = source('./views/GalleryPage.vue')
const editor = source('./views/EditorPage.vue')

/** 递归展开语言 JSON 键，确认详情滑动相关中英文资源保持同键。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('灵感图详情左右滑动', () => {
  it('图库打开详情时保存当前顺序与已应用请求，并用历史 token 绑定本轮来源', () => {
    expect(app).toContain(":key=\"`${galleryScope}:${pageRoute.name === 'edit-inspiration' ? 'edit-inspiration' : pageRoute.path}`\"")
    expect(gallery).toContain('saveGalleryDetailSequence({')
    expect(gallery).toContain('token: detailToken, scope, ids: items.value.map(record => record.business_id), records: [...items.value]')
    expect(gallery).toContain('currentId: item.business_id')
    expect(gallery).toContain('request: JSON.parse(JSON.stringify(appliedRequest))')
    expect(gallery).toContain('state: { galleryDetailKey: detailToken }')
    // 首屏/分页请求成功后才记录已应用参数，搜索防抖或加载中不启用滑动，避免列表与顺序错位。
    expect(gallery).toContain('appliedRequest = JSON.parse(JSON.stringify(requestOptions))')
    expect(gallery).toContain('!loading.value && !restoring && searchTimer === undefined && appliedRequest && items.value.length')
    expect(gallery).toContain('clearGalleryDetailSequence()')
    // 返回图库时合并滑到下一页后取回的记录，并按实际停留的 currentId 刷新卡片。
    expect(gallery).toContain('const detailSequence = galleryDetailSequenceForScope(scopeKey())')
    expect(gallery).toContain('const appended = detailSequence.records.filter(record => !known.has(record.business_id))')
    expect(gallery).toContain('if (detailSequence.currentId) openedImageID = detailSequence.currentId')
    expect(gallery).toContain("if (to.name !== 'edit-inspiration') clearGalleryDetailSequence()")
  })

  it('详情在同一实例内切换相邻图片：使用 replace 保留返回图库，不逐张增加历史', () => {
    expect(editor).toContain('watch(itemId, async (id, previous) => {')
    expect(editor).toContain('syncDetailSequence()')
    expect(editor).toContain('resetDetailForSwipeSwitch()')
    expect(editor).toContain('await loadExisting()')
    expect(editor).toContain("name: 'edit-inspiration', params: { id: nextId }, query: route.query")
    expect(editor).toContain('state: { ...(window.history.state || {}), galleryDetailKey: sequence.token }')
    expect(editor).toContain('adjacentGalleryDetailID(sequence.ids, itemId.value, delta)')
    expect(editor).toContain('sequence.ids.length < sequence.total')
    expect(editor).toContain('api.inspirations(sequence.page + 1, sequence.pageSize, sequence.request)')
    expect(editor).toContain('appendGalleryDetailPage(detailScope.value, sequence.token, result.items, result.page, result.total)')
    // 返回按钮在图库来源时回退；原 returnTo/策划来源分支保留。
    expect(editor).toContain("if (!route.query.returnTo && window.history.state?.back === '/inspirations') {")
  })

  it('仅在干净详情态启用滑动，触摸手势与既有缩放/长按/锚点/点击添加锚点隔离', () => {
    expect(editor).toContain('const canSwipeDetail = computed(')
    expect(editor).toContain('!managementMode.value && !route.query.returnTo')
    expect(editor).toContain('&& activeDetailSequence.value !== null')
    expect(editor).toContain('&& !isEditing.value && !loading.value && !saving.value')
    expect(editor).toContain('&& !anchorEditorOpen.value')
    expect(editor).toContain('&& !cropMode.value && !anchorMode.value && !watermarkMode.value')
    expect(editor).toContain('&& !zoomActive.value && !zoomFullscreen.value && !detailImageMenuOpen.value')
    expect(editor).toContain('@touchstart="beginPreviewPinch"')
    expect(editor).toContain('beginDetailSwipe(event)')
    expect(editor).toContain('moveDetailSwipe(event)')
    expect(editor).toContain('endDetailSwipe(event)')
    expect(editor).toContain("if (event?.type === 'touchcancel') cancelDetailSwipe()")
    expect(editor).toContain("target.closest('button,a,input,textarea,select,[contenteditable=\"true\"],[role=\"slider\"],.image-anchor,.image-anchor-resize,.image-watermark')")
    // 横向锁定后由翻页轨道 1:1 跟手；松手阈值统一读取共享灵敏度（8% 页宽或 0.18px/ms 轻扫）。
    expect(editor).toContain('Math.abs(dx) >= DETAIL_SWIPE_MIN_START && Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO')
    expect(editor).toContain('let delta = pagerSwipeDirection(dx, detailPageWidth.value, velocity)')
    expect(editor).toContain("window.addEventListener('keydown', onDetailKeydown)")
    expect(editor).toContain('detailImageLongPress.cancel()')
    expect(editor).toContain('suppressSwipeClick()')
  })

  it('r48：详情翻页复刻策划脚本的横向轨道与相邻页预取，滑动与键盘共用同一套翻页与交接', () => {
    // 轨道参数与策划脚本翻页一致：100% 页宽、12px 页间距、320ms 吸附；手势阈值读取共享灵敏度。
    expect(editor).toContain('const DETAIL_PAGE_GAP = 12')
    expect(editor).toContain('const DETAIL_PAGE_TRANSITION_MS = 320')
    expect(editor).toContain("import { pagerSwipeDirection, SWIPE_AXIS_RATIO, SWIPE_DIRECTION_LOCK_PX, SWIPE_HELD_STILL_MS } from '../swipeSensitivity'")
    expect(editor).toContain('const DETAIL_SWIPE_MIN_START = SWIPE_DIRECTION_LOCK_PX')
    expect(editor).toContain('const detailPagerPrev = computed(')
    expect(editor).toContain('const detailPagerNext = computed(')
    expect(editor).toContain('translate3d(${-(detailPagerIndex.value * (detailPageWidth.value + DETAIL_PAGE_GAP)) + detailPagerOffset.value}px, 0, 0)')
    // 相邻图预览与下一页分页提前准备；只保留相邻与交接目标，标题/当前图不被意外裁掉。
    expect(editor).toContain("import { inspirationImageVersion, loadDetailImage, loadManagedDetailImage, peekInspirationRecord, preloadInspirationDetail, takeDetailPreview, takeDetailRecord, type PreparedInspirationDetail } from '../images/detailImages'")
    expect(editor).toContain('function ensureDetailNeighbors(): void')
    expect(editor).toContain('const record = sequence.records.find(item => item.business_id === id)')
    expect(editor).toContain('void preloadInspirationDetail(record).then(prepared => {')
    expect(editor).toContain('if (detailPagerHandoff.value) keep.add(itemId.value)')
    expect(editor).toContain('if (!next && sequence.ids.length < sequence.total && !detailPagePrefetching) void ensureNextDetailPage()')
    // 轨道模板：上一张预览 / 当前实时画布 / 下一张预览，实时画布不放入 v-for，避免模板 ref 变成数组。
    expect(editor).toContain('class="detail-stage-pager"')
    expect(editor).toContain('class="detail-stage-track"')
    expect(editor).toContain('v-if="detailPagerPrev" class="detail-stage-page"')
    expect(editor).toContain('v-if="detailPagerNext" class="detail-stage-page"')
    expect(editor).toContain('v-if="detailPagerHandoff && detailPreviewViews[itemId] && !imageReady" class="detail-stage-preview is-handoff"')
    expect(editor).toContain('data-content-zoom-ignore')
    expect(editor).not.toContain('v-for="page in detailPagerPages"')
    // 拖动：锁方向后展开、跟手、松手吸附；第二指加入捏合立即放弃翻页。
    expect(editor).toContain('function expandDetailPager(): void')
    expect(editor).toContain('detailPagerOffset.value = detailDragOffset(dx)')
    expect(editor).toContain('if (dx < 0 && !detailPagerNeighbor(1)) return dx * 0.28')
    expect(editor).toContain('detailSwipeGesture = null')
    expect(editor).toContain('abortDetailPagerDrag()')
    expect(editor).toContain('function finishDetailTurn(delta: -1 | 0 | 1): void')
    expect(editor).toContain('detailTurnTimer = setTimeout(completeDetailTurn, DETAIL_PAGE_TRANSITION_MS)')
    // 首张继续右滑/末尾无下一页时应回弹；只有末尾分页尚未预取完成（已加载 < 总数）才退回即时导航。
    expect(editor).toContain('if (delta === 1 && sequence && sequence.ids.length < sequence.total) {')
    expect(editor).toContain('delta = 0')
    // 滑动与键盘共用 turnDetailPage；路由切换后保持轨道并用目标预览交接，新画布绘制两帧后收起。
    expect(editor).toContain('function turnDetailPage(delta: -1 | 1): void')
    expect(editor).toContain("turnDetailPage(event.key === 'ArrowRight' ? 1 : -1)")
    expect(editor).toContain('const fromPager = detailPagerTurning.value')
    expect(editor).toContain('detailPagerHandoff.value = true')
    expect(editor).toContain('watch([loading, imageReady], ([isLoading, ready]) => {')
    expect(editor).toContain('if (!ready) { completeDetailHandoff(); return }')
    expect(editor).toContain('function completeDetailHandoff(): void')
    expect(editor).toContain('if (!detailPagerDragging.value && !detailPagerTurning.value && !detailPagerHandoff.value) detailPagerAnimate.value = true')
    // 减少动态效果时跳过轨道动画；直接打开/编辑态保持原有加载与编辑路径。
    expect(editor).toContain('function detailPrefersReducedMotion(): boolean')
    expect(editor).toContain('if (!nextId || detailPrefersReducedMotion()) { void navigateDetail(delta); return }')
    expect(editor).toContain('if (isExisting.value) void loadExisting()')
    expect(editor).toContain('function scheduleDetailNeighbors(delay = 90): void')
    // 轨道样式与策划翻页一致：视口裁切、页 100% 宽、320ms 缓动，拖动/瞬时收起无过渡。
    expect(editor).toContain('.detail-stage-pager { position: relative; overflow: hidden; }')
    expect(editor).toContain('.detail-stage-track { display: flex; gap: 12px; will-change: transform; transition: transform .3s cubic-bezier(.22, .61, .36, 1); }')
    expect(editor).toContain('.detail-stage-track.is-dragging,')
    expect(editor).toContain('.detail-stage-page { position: relative; flex: 0 0 100%; min-width: 0; }')
  })

  it('r52：底部说明与锚点随翻页轨道同步移动，相邻页和交接层提前渲染锚点与说明，不再用淡出制造闪现', () => {
    // 说明区与图片轨道使用同一页宽和同一 transform，拖动时一起跟手而不是在松手后突然替换。
    expect(editor).toContain('class="detail-caption-viewport"')
    expect(editor).toContain('class="detail-caption-track"')
    expect(editor).toContain(':style="detailTrackStyle"')
    expect(editor.match(/class="detail-caption-track"/g)).toHaveLength(1)
    expect(editor).toContain('class="detail-caption-page is-preview"')
    expect(editor).toContain('detailCaptionPreviews')
    expect(editor).not.toContain('detailCaptionPages')
    expect(editor).not.toMatch(/is-pager-dragging \.detail-caption,[\s\S]{0,80}opacity: 0/)
    // 相邻预览与交接覆盖层都使用已预取记录的锚点视图，且与当前画布共用坐标/字号算法。
    expect(editor).toContain('function detailPreviewFrameSize')
    expect(editor).toContain('const detailPreviewViews = computed<Record<string, DetailPreviewView>>')
    expect(editor).toContain('const detailCaptionRecord = computed<InspirationRecord | null>')
    expect(editor).toContain('detailPreviewViews[itemId]')
    expect(editor.match(/class="image-anchor is-preview"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(editor.match(/class="detail-preview-frame"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(editor).toContain('.detail-preview-frame')
    expect(editor).toContain('.image-anchor.is-preview .image-anchor-body')
    // 备注空行折叠为紧凑行，标签缩小并统一放入轻量说明卡片。
    expect(editor).toContain("import { detailNoteLines } from '../images/inspirationDetailCaption'")
    expect(editor).toContain('class="detail-note-lines"')
    expect(editor).toContain('class="detail-note-readonly"')
    expect(editor).toContain('.detail-caption { display: grid; align-content: start; gap: 9px; max-width: 760px; margin: 0 auto; padding: 12px 14px;')
    expect(editor).toContain('.detail-tag-pill, .detail-tag-more { position: relative; display: inline-flex; min-height: 30px;')
    expect(editor).toContain('.detail-tag-pill, .detail-tag-more { min-height: 30px; flex: 0 0 auto; padding: 5px 10px; font-size: 11.5px; }')
    expect(editor).not.toContain('.detail-tag-pill, .detail-tag-more { min-height: 38px;')
    expect(editor).toContain('.editor-page.is-detail .editor-main { display: flex; min-height: 100dvh; flex-direction: column; padding-bottom: calc(8px + env(safe-area-inset-bottom)) !important; }')
    expect(editor).toContain('.detail-caption-viewport { overflow: hidden; margin-top: 12px; }')
    expect(editor).toContain('.detail-caption-track { display: flex; gap: 12px;')
  })

  it('r54：相邻预览与当前页共用旧模板迁移，移动端说明区定高避免翻页时图片缩小再放大', () => {
    // 预取记录不能直接展示原始 image_note：旧版策划模板会先露出“动作与引导/点击填写”占位语。
    expect(editor).toContain('function detailRecordNoteLines')
    expect(editor).toContain('const data = normalizeProjectScriptTemplateData(source.data) ?? source.data')
    expect(editor).toContain("return typeof document.image_note === 'string' ? detailNoteLines(document.image_note) : []")
    // 移动端说明区固定高度；轨道各页等高，卡片内部滚动，图片舞台不再被相邻长短备注挤压。
    expect(editor).toContain('.detail-caption-viewport { height: 132px; }')
    expect(editor).toContain('.detail-caption-track { height: 100%; align-items: stretch; }')
    expect(editor).toContain('.detail-caption-page { display: flex; min-height: 0; }')
    expect(editor).toContain('flex: 1; min-width: 0; max-height: 100%; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none;')
  })

  it('r57：相邻预览与当前画布共用背景框裁切、渐变遮罩和说明文字度量，避免换页时背景亮暗与字号跳变', () => {
    // 背景画布按 stage+88px 的外扩框比例裁切，和相邻预览 object-fit: cover 的取景一致。
    expect(editor).toContain('const DETAIL_BACKDROP_INSET = 44')
    expect(editor).toContain('const backdropWidth = stageWidth + DETAIL_BACKDROP_INSET * 2')
    expect(editor).toContain('const backdropHeight = stageHeight + DETAIL_BACKDROP_INSET * 2')
    expect(editor).toContain('const backdropRatio = backdropWidth / backdropHeight')
    expect(editor).toContain('backdrop.width = Math.max(1, Math.min(480, Math.round(backdropWidth)))')
    // 当前画布和相邻预览共用 44px 外扩、同一模糊/饱和/透明度/缩放，并共用移动端上下渐隐。
    expect(editor).toContain('.canvas-backdrop { position: absolute; inset: -44px; width: calc(100% + 88px); height: calc(100% + 88px); max-width: none; max-height: none; filter: blur(34px) saturate(1.18); opacity: .58; transform: scale(1.04); pointer-events: none; }')
    expect(editor).toContain('.detail-stage-preview-backdrop { z-index: 0; object-fit: cover; }')
    expect(editor).toContain('.canvas-backdrop { z-index: -1; }')
    expect(editor).not.toContain('.canvas-backdrop { position: absolute; z-index: -1; inset: -36px;')
    expect(editor).toContain('.is-detail .canvas-stage { background-color: #09090b; }')
    expect(editor).toContain('.editor-page.is-detail .detail-stage-preview::after { position: absolute; z-index: 0; inset: 0; background: linear-gradient(180deg, rgb(0 0 0 / 9%), transparent 18%, transparent 82%, rgb(0 0 0 / 6%)); content: \'\'; pointer-events: none; }')
    // 相邻预览的只读备注与当前可点击备注共用 13px 字号、1.55 行高、30px 最小高度和移动端字距。
    expect(editor).toContain('.detail-note-trigger, .detail-note-readonly { font-size: 13px; line-height: 1.55; letter-spacing: 0; }')
    expect(editor).toContain('.detail-note-readonly { min-height: 32px; }')
    expect(editor).toContain('.detail-note-trigger, .detail-note-readonly { letter-spacing: -.004em; }')
    expect(editor).toContain('.detail-note-readonly { min-height: 30px; }')
    // 标签 pill 在当前页是 button、预览是 span；显式字距为 0，避免按钮默认字距与继承值形成宽度差。
    expect(editor).toContain('font-size: 11.5px; letter-spacing: 0; line-height: 1; white-space: nowrap;')
  })

  it('删除照片防重入；图片操作层与其余图片入口不提供复制图片', () => {
    expect(editor).toContain('const deletingDetailImage = ref(false)')
    expect(editor).toContain('if (!imageID || deletingDetailImage.value) return')
    expect(editor).toContain('deletingDetailImage.value = true')
    expect(editor).toContain(':disabled="deletingDetailImage"')
    expect(editor).toContain('if (deletingDetailImage.value) return false')
    expect(editor).not.toContain("t('contextMenu.copyImage')")
    expect(editor).not.toContain('copyDetailImage')
    expect(editor).toContain('.detail-image-actions-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }')
    const clipboard = source('./context-menu/clipboard.ts')
    expect(clipboard).not.toContain('copyImage')
    const menu = source('./context-menu/galleryImageMenu.ts')
    expect(menu).not.toContain('copyLabel')
    expect(source('./projects/resourceContextMenu.ts')).not.toContain("t('copyImage')")
    const zh = JSON.parse(source('./i18n/context-menu.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('./i18n/context-menu.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    expect('copyImage' in zh).toBe(false)
    expect('copyImage' in en).toBe(false)
  })

  it('旧版脚本模板在详情与脚本浏览读取时迁移；删除确认说明会同步移除策划引用', () => {
    expect(editor).toContain('normalizeProjectScriptTemplateData')
    expect(editor).toContain('function parseDetailDocument(data: Record<string, unknown>): EditorDocument')
    expect(editor).toContain('return parseEditorDocument(normalizeProjectScriptTemplateData(data) ?? data)')
    const orgZh = JSON.parse(source('./i18n/organizations.zh-CN.json')) as Record<string, unknown>
    const orgEn = JSON.parse(source('./i18n/organizations.en-US.json')) as Record<string, unknown>
    expect(orgZh.deleteImageConfirm).toContain('同时从相关策划中移除')
    expect(orgEn.deleteImageConfirm).toContain('also be removed from those project documents')
    const galleryZh = JSON.parse(source('./i18n/gallery.zh-CN.json')) as Record<string, unknown>
    expect((galleryZh.management as Record<string, string>).deleteConfirm).toContain('同时从相关策划中移除')
    const commonZh = JSON.parse(source('./i18n/common.zh-CN.json')) as Record<string, Record<string, string>>
    const commonEn = JSON.parse(source('./i18n/common.en-US.json')) as Record<string, Record<string, string>>
    expect(commonZh.errors?.conflict).toBeTruthy()
    expect(commonEn.errors?.conflict).toBeTruthy()
  })
})
