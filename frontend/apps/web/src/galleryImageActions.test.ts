import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('灵感库长按单图与批量操作', () => {
  it('长按菜单接入批量、添加到、下载、删除四个入口', () => {
    const page = source('./views/GalleryPage.vue')
    const menu = source('./context-menu/galleryImageMenu.ts')
    expect(menu).toContain("label: options.batchLabel, run: options.batch")
    expect(menu).toContain("label: options.downloadLabel, run: options.onDownload")
    expect(menu).toContain("label: options.deleteLabel, run: options.onDelete, danger: true")
    expect(page).toContain("batchLabel: t('contextMenu.batchImage')")
    expect(page).toContain("downloadLabel: t('contextMenu.download')")
    expect(page).toContain("deleteLabel: t('gallery.management.delete')")
    expect(page).toContain('onDownload: () => downloadSingleImage(item)')
    expect(page).toContain('onDelete: () => deleteSingleImage(item)')
    expect(page).toContain('function releaseLongPressClick(): void { gesture.consumeClick() }')
  })

  it('单张下载复用原图读取与平台保存，单张删除需要确认并更新列表和总数', () => {
    const page = source('./views/GalleryPage.vue')
    expect(page).toContain('async function saveInspirationImage(item: InspirationRecord, handoffOnAndroid = false)')
    expect(page).toContain('blob = await api.download(item.image_key)')
    expect(page).toContain('suppressSuccessMessage: true')
    expect(page).toContain('async function downloadSingleImage(item: InspirationRecord)')
    expect(page).toContain('saveInspirationImage(item, true)')
    expect(page).toContain('androidImageHandoff: handoffOnAndroid')
    expect(page).toContain('Activity 交接模式由原生 Toast 报告最终写入结果')
    expect(page).toContain('async function deleteSingleImage(item: InspirationRecord)')
    expect(page).toContain("t('gallery.management.deleteSingleConfirm')")
    expect(page).toContain('await api.deleteInspiration(item.business_id)')
    expect(page).toContain('items.value = items.value.filter(candidate => candidate.business_id !== item.business_id)')
    expect(page).toContain('total.value = Math.max(0, total.value - 1)')
  })

  it('批量模式保留添加到、下载、删除三个操作，并将入口文案改为批量', () => {
    const page = source('./views/GalleryPage.vue')
    expect(page).toContain(':aria-label="t(\'contextMenu.batchImage\')"')
    expect(page).toContain('@click="downloadManagedImages"')
    expect(page).toContain('@click="openManagementProjectPicker"')
    expect(page).toContain('@click="deleteManagedImages"')
    expect(page).toContain("t('gallery.management.download')")
    expect(page).toContain("t('gallery.management.add')")
    expect(page).toContain("t('gallery.management.delete')")
    expect(page).toContain("t('gallery.management.exit')")
    expect(page).toContain(':aria-label="t(\'gallery.management.download\')"')
    expect(page).toContain(':title="t(\'gallery.management.add\')"')
    expect(page).not.toContain("</el-icon><span>{{ t('gallery.management.download') }}</span>")
    expect(page).not.toContain("</el-icon><span>{{ t('gallery.management.add') }}</span>")
    expect(page).not.toContain("</el-icon><span>{{ t('gallery.management.delete') }}</span>")
    expect(page).not.toContain("</el-icon><span>{{ t('gallery.management.exit') }}</span>")
    expect(page).toContain('.gallery-manage-actions button .el-icon { font-size: 19px; }')
  })

  it('新增批量与单图确认文案中英文同键', () => {
    const zhContext = JSON.parse(source('./i18n/context-menu.zh-CN.json')) as Record<string, string>
    const enContext = JSON.parse(source('./i18n/context-menu.en-US.json')) as Record<string, string>
    expect(zhContext.batchImage).toBe('批量')
    expect(enContext.batchImage).toBe('Batch')
    const zhGallery = JSON.parse(source('./i18n/gallery.zh-CN.json')) as { management: Record<string, string> }
    const enGallery = JSON.parse(source('./i18n/gallery.en-US.json')) as { management: Record<string, string> }
    expect(Object.keys(zhGallery.management).sort()).toEqual(Object.keys(enGallery.management).sort())
    expect(zhGallery.management.deleteSingleConfirm).toBeTruthy()
    expect(enGallery.management.deleteSingleConfirm).toBeTruthy()
    expect(zhGallery.management.exit).toBe('退出批量')
    expect(enGallery.management.exit).toBe('Exit batch')
  })

  it('灵感库右下角加号提升到 body 顶层并始终渲染，批量时上移避让', () => {
    const page = source('./views/GalleryPage.vue')
    const css = source('./refined-ui.css')
    expect(page).toContain('<Teleport to="body">')
    expect(page).toContain('<CreateFab class="gallery-create-fab" :class="{ \'is-batch\': manageMode }"')
    expect(page).not.toContain('<CreateFab v-if="!manageMode"')
    expect(css).toContain('body .gallery-create-fab.is-batch.create-fab')
    expect(css).toContain('bottom: calc(160px + env(safe-area-inset-bottom));')
    expect(css).toContain('bottom: calc(224px + env(safe-area-inset-bottom));')
  })
})
