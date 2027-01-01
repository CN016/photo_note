import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const gallery = source('./views/GalleryPage.vue')
const editor = source('./views/EditorPage.vue')

describe('灵感库点击照片进入详情', () => {
  it('点击立即开始路由跳转，不等待后台预览下载、解码或编码', () => {
    const start = gallery.indexOf('async function openDetail')
    const end = gallery.indexOf('const items = ref', start)
    const body = gallery.slice(start, end)
    // 点击捕获阶段已记录缩略图快照；进入函数同步完成防重入、预取结果检查与来源序列保存。
    expect(body).toContain('event.preventDefault()')
    expect(body).toContain('const detailKey = inspirationDetailKey(item)')
    expect(body).toContain('const prepared = inspirationDetails.peekValue(detailKey)')
    expect(body).toContain('prepareListImage(marker, prepared.image)')
    expect(body).toContain('capturePreparedOrigin(marker)')
    expect(body).toContain('prepareDetailRecord(prepared.record)')
    // 就绪时交接已渲染预览；未就绪时只交接列表已显示的低清预览，不再另起重复的高清解码。
    expect(body).toContain('prepareDetailPreview(item.business_id, {')
    expect(body).toContain("visibleImage.classList.contains('thumbnail-detail')")
    expect(body).not.toContain('preloadInspirationDetail(')
    expect(body).not.toContain('await pending')
    expect(body).not.toContain('await prepared')
    expect(body).toContain('await router.push(')
    // 跳转前不存在等待预取的 await；唯一的 await 是 router.push 与导航结果处理。
    const beforePush = body.slice(0, body.indexOf('await router.push('))
    expect(beforePush).not.toContain('await ')
  })

  it('详情页复用点击交接的记录，并加入列表仍在进行的元数据请求', () => {
    expect(editor).toContain('const handed = !managementMode.value ? takeDetailRecord(itemId.value) : null')
    expect(editor).toContain('const pendingRecord = !managementMode.value ? peekInspirationRecord(itemId.value) : undefined')
    expect(editor).toContain('const loaded = handed ?? await (pendingRecord ?? api.inspiration(itemId.value))')
    expect(editor).toContain("const previewSeed = !managementMode.value ? takeDetailPreview(itemId.value, loaded.updated_at || '') : null")
    // 列表低清预览只用于无旋转/裁切/颜色偏移的文档；已渲染的详情预取始终可作为最终布局预览。
    expect(editor).toContain('const provisional: PreparedInspirationDetail | null = previewSeed')
    expect(editor).toContain("detailStageViewport.value?.querySelector<HTMLElement>('.detail-stage-preview.is-handoff .detail-preview-frame')")
    expect(editor).toContain('if (previewFrame) detailImageReady(previewFrame)')
    expect(editor).toContain('await waitForSharedOpenSettle()')
    expect(editor).toContain('await waitForMotionImagesRemoved()')
    // 相邻页后台预取等在共享进入动画与交接淡出之后启动，避免 PNG 编码阻塞入场。
    expect(editor).toContain('function scheduleDetailNeighbors(delay = 90): void')
    expect(editor).toContain("if (typeof window.requestIdleCallback === 'function')")
    expect(editor).toContain('if (isExisting.value) void loadExisting()')
    // 普通详情与列表预取使用同一内容版本读取工作图，命中同一份在途/持久化缓存。
    expect(editor).toContain("download: (key: string) => managementMode.value ? loadManagedDetailImage(itemId.value, key, managementOrgID.value) : loadDetailImage(key, record.value ? inspirationImageVersion(record.value) : '')")
  })

  it('进入动画优先使用已加载的高清详情预览，避免放大低清缩略图', () => {
    const motion = source('./motion/imageMotion.ts')
    expect(motion).toContain("marker.querySelector<HTMLImageElement>('.thumbnail-frame img.thumbnail-detail.ready')")
    // 详情预览层可先于真实画布成为交接目标；快照层尚未挂载时先记住目标，attach 后立即对齐。
    expect(motion).toContain('export function detailImageReady(target: HTMLCanvasElement | HTMLElement): void')
    expect(motion).toContain('pendingReadyTargets.set(root, target)')
    expect(motion).toContain('applyDetailReady(root, state, pending)')
  })
})
