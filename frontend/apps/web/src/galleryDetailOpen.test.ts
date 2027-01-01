import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const gallery = source('./views/GalleryPage.vue')
const editor = source('./views/EditorPage.vue')

/** 2026-11-17 00:26 的打开版本：先准备 1600px 详情预览，再以 160ms 线性共享元素动画展开。 */
describe('灵感库进入详情（恢复 2026-11-17 线性开合版本）', () => {
  it('点击先等待详情预览任务完成，再以已渲染预览启动共享元素动画', () => {
    const start = gallery.indexOf('async function openDetail')
    const end = gallery.indexOf('const items = ref', start)
    const body = gallery.slice(start, end)
    expect(body).toContain('const pending = inspirationDetails.peek(inspirationDetailKey(item)) ?? preloadInspirationDetail(item)')
    expect(body).toContain('const prepared = await pending')
    expect(body).toContain('if (version !== openVersion || !active.value || !alive || scope !== scopeKey() || !marker.isConnected) return')
    expect(body).toContain('prepareListImage(marker, prepared.image)')
    expect(body).toContain('capturePreparedOrigin(marker)')
    expect(body).toContain('prepareDetailRecord(prepared.record)')
    expect(body).toContain('await router.push(')
    // 恢复旧版本：路由跳转前必须等待详情预览任务，而不是先跳转再用临时预览。
    const beforePush = body.slice(0, body.indexOf('await router.push('))
    expect(beforePush).toContain('await pending')
    expect(body).not.toContain('prepareDetailPreview')
    expect(gallery).not.toContain('prepareDetailPreview')
  })

  it('详情页沿用 2026-11-17 的 160ms 线性开合与 20ms 像素交接', () => {
    const timing = source('./motion/motionTiming.ts')
    expect(timing).toContain('export const IMAGE_EXPAND_SECONDS = 0.16')
    expect(timing).toContain('export const IMAGE_HANDOFF_SECONDS = 0.02')
    expect(timing).toContain("export const IMAGE_EXPAND_EASE = 'none'")
    const navigation = source('./motion/navigationMotion.ts')
    expect(navigation).toContain('duration: WINDOW_MOTION_DURATION, ease: IMAGE_EXPAND_EASE')
    expect(navigation).not.toContain('waitForSharedOpenSettle')
    const motion = source('./motion/imageMotion.ts')
    expect(motion).toContain('export function detailImageReady(canvas: HTMLCanvasElement): void')
    expect(motion).not.toContain('pendingReadyTargets')
    expect(motion).not.toContain('waitForMotionImagesRemoved')
  })

  it('详情页恢复立即加载工作图与相邻预览，不再使用临时预览和空闲调度', () => {
    expect(editor).toContain("import { inspirationImageVersion, loadDetailImage, loadManagedDetailImage, peekInspirationRecord, preloadInspirationDetail, takeDetailRecord, type PreparedInspirationDetail } from '../images/detailImages'")
    expect(editor).toContain('const handed = !managementMode.value ? takeDetailRecord(itemId.value) : null')
    expect(editor).toContain('const pendingRecord = !managementMode.value ? peekInspirationRecord(itemId.value) : undefined')
    expect(editor).toContain('const loaded = handed ?? await (pendingRecord ?? api.inspiration(itemId.value))')
    expect(editor).toContain("download: (key: string) => managementMode.value ? loadManagedDetailImage(itemId.value, key, managementOrgID.value) : loadDetailImage(key, record.value ? inspirationImageVersion(record.value) : '')")
    expect(editor).toContain('if (isExisting.value) { ensureDetailNeighbors(); void loadExisting() }')
    expect(editor).not.toContain('takeDetailPreview')
    expect(editor).not.toContain('waitForSharedOpenSettle')
    expect(editor).not.toContain('waitForMotionImagesRemoved')
    expect(editor).not.toContain('scheduleDetailNeighbors')
    expect(editor).not.toContain('const provisional')
    expect(editor).not.toContain('prepareDetailPreview')
  })
})
