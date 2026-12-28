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
    expect(editor).toContain('Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.4')
    expect(editor).toContain("window.addEventListener('keydown', onDetailKeydown)")
    expect(editor).toContain('detailImageLongPress.cancel()')
    expect(editor).toContain('suppressSwipeClick()')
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
