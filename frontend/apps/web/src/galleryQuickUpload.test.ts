import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('灵感库加号直选相册与右上角上传进度', () => {
  it('加号直接打开多选图片框并进入共享队列，不再跳转独立上传页', () => {
    const gallery = source('./views/GalleryPage.vue')
    expect(gallery).toContain('@select="openUploadPicker"')
    expect(gallery).not.toContain('to="/inspirations/new"')
    expect(gallery).toContain('type="file" accept="image/*,.heic,.heif" multiple')
    expect(gallery).toContain('enqueueInspirationFiles(files)')
    expect(gallery).toContain("input.value = ''")
    expect(gallery).toContain('function openUploadPicker(): void')
  })

  it('首页监听共享队列结算版本，刷新列表和日历计数并清理旧快照', () => {
    const gallery = source('./views/GalleryPage.vue')
    expect(gallery).toContain('watch(() => inspirationUploadState.settledRevision')
    expect(gallery).toContain('function applyUploadSettlementRefresh(): boolean')
    expect(gallery).toContain('appliedUploadRevision = inspirationUploadState.settledRevision')
    expect(gallery).toContain('libraryRevision.value += 1')
    expect(gallery).toContain('if (applyUploadSettlementRefresh()) return')
  })

  it('进度入口仅在灵感库首页和账号范围内显示，切换账号范围清空共享队列', () => {
    const app = source('./App.vue')
    expect(app).toContain('<InspirationUploadProgress v-if="auth.user && route.name === \'gallery\'')
    expect(app).toContain('resetInspirationUploads()')
    expect(app).toContain('loadInspirationUploadHistory(auth.user.business_id, auth.orgid)')
    expect(app).toContain('!primarySwipePreview.active && navigationDrawer.progress === 0')
  })

  it('无任务时进度入口仍作为上传记录按钮，抽屉列出一张张图片状态与近一个月历史', () => {
    const panel = source('./components/InspirationUploadProgress.vue')
    expect(panel).toContain('upload-progress-item')
    expect(panel).toContain('inspirationUploadHistoryState')
    expect(panel).toContain('historySection')
    expect(panel).toContain('historyEmpty')
    expect(panel).toContain('historyButtonLabel')
    expect(panel).toContain('Clock')
    expect(panel).not.toContain('v-if="totalCount"')
    expect(panel).toContain('retryFailedInspirationUploads')
    expect(panel).toContain('retryInspirationUploadItem')
    expect(panel).toContain('dismissFinishedInspirationUploads')
    expect(panel).toContain('upload-progress-summary')
    expect(panel).toContain('pinInspirationUploadResults')
    expect(panel).not.toContain('<svg')
  })

  it('独立上传页复用共享队列，离开时释放结果固定并保留后台任务', () => {
    const page = source('./views/InspirationUploadPage.vue')
    expect(page).toContain('enqueueInspirationFiles(files)')
    expect(page).toContain('pinInspirationUploadResults()')
    expect(page).toContain('unpinInspirationUploadResults()')
    expect(page).not.toContain('api.createInspiration')
    expect(page).not.toContain('let disposed')
  })

  it('已选照片可在应用内全屏浏览并左右滑动切换，上传页与进度抽屉共用同一预览', () => {
    const preview = source('./components/InspirationUploadPreview.vue')
    const page = source('./views/InspirationUploadPage.vue')
    const panel = source('./components/InspirationUploadProgress.vue')
    expect(preview).toContain('@touchstart.passive="onTouchStart"')
    expect(preview).toContain('@touchmove="onTouchMove"')
    expect(preview).toContain('@touchend="onTouchEnd"')
    // 已选照片预览与图片详情、日历共用轻扫阈值，不再需要拖过 56px。
    expect(preview).toContain("import { pagerSwipeDirection, SWIPE_HELD_STILL_MS } from '../swipeSensitivity'")
    expect(preview).toContain('const direction = horizontal ? pagerSwipeDirection(deltaX, window.innerWidth, heldStill ? 0 : velocity) : 0')
    expect(preview).toContain('ArrowLeft')
    expect(preview).toContain('ArrowRight')
    expect(preview).toContain('aria-modal="true"')
    expect(preview).toContain('event.key === \'ArrowLeft\'')
    expect(preview).toContain('event.key === \'ArrowRight\'')
    expect(preview).toContain('previousBodyOverflow')
    expect(page).toContain('<InspirationUploadPreview v-if="previewID !== null"')
    expect(page).toContain('class="upload-card-preview-open"')
    expect(page).toContain('@click="openPreview(item)"')
    expect(panel).toContain('<InspirationUploadPreview v-if="previewID !== null"')
    expect(panel).toContain('inspirationUpload.browseImages')
    expect(panel).toContain('openPreview(item)')
    expect(panel).toContain('previewRecord(record)')
    expect(panel).toContain('if (!visible) previewID.value = null')
    expect(panel).toContain('reselectHistory(record)')
    expect(panel).toContain('class="upload-progress-reselect-input"')
    expect(panel).toContain('enqueueInspirationFiles(files)')
    expect(panel).toContain('inspirationUpload.retryImage')
    expect(panel).toContain('inspirationUpload.reselectImage')
    expect(panel).toContain('canRetryStoredRecord(record)')
    expect(panel).toContain('retryStoredRecord(record)')
    expect(panel).toContain('retryStoredFailedUpload(record.id)')
    expect(panel).toContain('inspirationUpload.retryFileMissing')
  })

  it('上传进度新增文案中英文同键且完整', () => {
    const zh = JSON.parse(source('./i18n/inspiration-upload.zh-CN.json')) as Record<string, string>
    const en = JSON.parse(source('./i18n/inspiration-upload.en-US.json')) as Record<string, string>
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    const keys = [
      'panelTitle', 'panelListLabel', 'progressButtonActive', 'progressButtonDone', 'progressButtonFailed',
      'panelSummaryActive', 'panelSummaryDone', 'panelSummaryFailed', 'countDone', 'countUploading',
      'countFailed', 'failedShort', 'retryItem', 'clearFinished', 'activeSection', 'historySection',
      'historyListLabel', 'historySummary', 'historyEmpty', 'historyButtonLabel', 'historyButtonLabelWithCount',
      'previewDialogLabel', 'previewCounter', 'previewSwipeHint', 'previewPrevious', 'previewNext', 'previewClose',
      'viewImage', 'browseImages', 'processingFailed', 'reselectImage', 'reselectItem', 'retryImage', 'retryFileMissing',
    ]
    for (const key of keys) {
      expect(zh[key], `zh ${key}`).toBeTruthy()
      expect(en[key], `en ${key}`).toBeTruthy()
    }
  })

  it('Android 纯图片请求改走应用内相册，视频与文档仍保留系统选择器', () => {
    const picker = source('../../android/native/app/src/main/java/love/imcn016/photo/MediaPicker.java')
    const activity = source('../../android/native/app/src/main/java/love/imcn016/photo/MainActivity.java')
    const gallery = source('../../android/native/app/src/main/java/love/imcn016/photo/ImageGalleryActivity.java')
    expect(picker).toContain('usesInAppGallery')
    expect(activity).toContain('MediaPicker.usesInAppGallery(prompt.mimeTypes)')
    expect(activity).toContain('ImageGalleryActivity.createIntent')
    expect(gallery).toContain('READ_MEDIA_IMAGES')
    expect(gallery).toContain('ImageGalleryGesture.targetIndex')
    expect(gallery).toContain('MotionEvent.ACTION_DOWN')
    expect(gallery).toContain('previewImage.setImageBitmap(result)')
    expect(picker).toContain('PickMultipleVisualMedia')
    expect(picker).toContain('ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(context)')
    expect(activity).toContain('prompt.mimeTypes')
    expect(activity).toContain('prompt.type == FilePrompt.Type.MULTIPLE')
  })
})
