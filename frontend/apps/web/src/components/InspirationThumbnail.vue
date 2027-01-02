<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { InspirationRecord } from '../api/types'
import { isTransientRequestError } from '../api/types'
import { anchorToView, clampAnchorLabelScale, parseEditorDocument, type EditorDocument } from '../../../../packages/editor-core/src'
import { decodeImagePreview, releaseCanvas, renderDocumentPreview } from '../../../../packages/image-processing/src'
import { loadThumbnail } from '../images/thumbnails'
import { thumbnailNeedsOriginalResolution } from '../images/thumbnailResolution'
import ImageAnchorMarker from './ImageAnchorMarker.vue'
import { ANCHOR_TITLE_BASE_FONT_SIZE, anchorNoteTitle, thumbnailAnchorTextScale } from '../views/editorAnchorLayout'
import {
  inspirationDetailKey,
  inspirationDetails,
  inspirationImageVersion,
  loadDetailImage,
  preloadInspirationDetail,
  type InspirationDetailSeed,
} from '../images/detailImages'

type ThumbnailRecord = Pick<InspirationRecord, 'file_name' | 'image_key'> & {
  business_id?: string
  updated_at?: string
  data?: Record<string, unknown>
  file_hash?: string | null
}
const props = defineProps<{
  record: ThumbnailRecord
  loadImage?: (key: string) => Promise<Blob>
  showAnchors?: boolean
  detailTransition?: boolean
  /** 图库缩略图默认裁切填满；策划详情脚本块传入 contain 以完整展示图片并等比缩放。 */
  fit?: 'cover' | 'contain'
  /** 图库大图格在缩略图会被放大时自动换用原图；仅接近视口时请求，离开后释放大图。 */
  adaptiveResolution?: boolean
}>()
const { t } = useI18n()
const element = ref<HTMLElement | null>(null)
const detailImage = ref<HTMLImageElement | null>(null)
const previewUrl = ref<string | null>(null)
const detailUrl = ref<string | null>(null)
const previewReady = ref(false)
const detailReady = ref(false)
const highResUrl = ref<string | null>(null)
const highResReady = ref(false)
const isNearViewport = ref(false)
const failed = ref(false)
const imageSize = ref({ width: 0, height: 0 })
const frameSize = ref({ width: 0, height: 0 })
const resolvedDocument = ref<EditorDocument | null>(null)
let resizeObserver: ResizeObserver | null = null
let detailObserver: IntersectionObserver | null = null
let resolutionObserver: IntersectionObserver | null = null
let previewVersion = 0
let detailVersion = 0
let highResVersion = 0
let detailRequested = false
let highResRequested = false
let highResFallbackTried = false
let highResFailed = false
let highResBytes: Blob | null = null
let retryTimer: number | undefined
let retryAttempt = 0
let retryableFailure = false

const listDocumentData = computed(() => parseEditorDocument(props.record.data ?? {}))
const documentData = computed(() => resolvedDocument.value ?? listDocumentData.value)
const canResolveDetail = computed(() => Boolean(props.detailTransition && props.showAnchors && props.record.business_id && props.record.updated_at))

/** 归一化编辑坐标先映射旋转裁切，再按 cover 裁切或 contain 完整适配的居中偏移补偿。 */
const anchors = computed(() => {
  if (!props.showAnchors || !imageSize.value.width || !frameSize.value.width) return []
  const { width, height } = frameSize.value
  const contain = props.fit === 'contain'
  const scale = contain
    ? Math.min(width / imageSize.value.width, height / imageSize.value.height)
    : Math.max(width / imageSize.value.width, height / imageSize.value.height)
  const renderedWidth = imageSize.value.width * scale
  const renderedHeight = imageSize.value.height * scale
  return documentData.value.anchors.flatMap((anchor, index) => {
    const point = anchorToView(anchor, documentData.value)
    const x = point.x * renderedWidth + (contain ? (width - renderedWidth) / 2 : -(renderedWidth - width) / 2)
    const y = point.y * renderedHeight + (contain ? (height - renderedHeight) / 2 : -(renderedHeight - height) / 2)
    if (!point.visible || x < 0 || y < 0 || x > width || y > height) return []
    const title = anchorNoteTitle(anchor.note)
    const imageTextScale = thumbnailAnchorTextScale(renderedWidth)
    const labelScale = clampAnchorLabelScale(anchor.label_scale ?? 1)
    const visualScale = imageTextScale * labelScale
    // 列表标题只保留第一行，并跟随图片实际渲染宽度缩放；落点坐标始终独立于文字尺寸。
    return [{
      id: anchor.id,
      title,
      x,
      y,
      style: {
        left: `${x}px`,
        top: `${y}px`,
        '--anchor-title-font-size': `${ANCHOR_TITLE_BASE_FONT_SIZE * imageTextScale}px`,
        '--anchor-label-scale': `${labelScale}`,
        '--anchor-marker-dot-size': `${10 * visualScale * .48}px`,
        '--thumbnail-anchor-note-width': `${Math.max(36 * visualScale, Math.min(width - x - 8, 160 * visualScale))}px`,
      },
    }]
  })
})
const imageName = computed(() => props.record.file_name || t('gallery.untitled'))
const imageLabel = computed(() => t('gallery.openImage', { name: imageName.value }))
const imageKey = computed(() => props.record.image_key)
/** 图库大图格的显示框在设备像素下超过缩略图分辨率时，改用原图保持清晰。 */
const displayNeedsOriginal = computed(() => {
  if (!props.adaptiveResolution) return false
  return thumbnailNeedsOriginalResolution(
    frameSize.value.width,
    frameSize.value.height,
    typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
    imageSize.value.width,
    imageSize.value.height,
  )
})

function imageLoaded(event: Event): void {
  const image = event.target as HTMLImageElement
  imageSize.value = { width: image.naturalWidth, height: image.naturalHeight }
}

/** 预览图完成解码后再撤下灰块，避免对象地址已生成但首帧尚未绘制的空白间隙。 */
function previewImageLoaded(event: Event): void {
  imageLoaded(event)
  previewReady.value = true
}

function detailLoaded(): void {
  detailReady.value = true
}

/** 高清图完成解码后同步刷新尺寸与透明度，锚点立即使用最终像素比例。 */
function detailImageLoaded(event: Event): void {
  imageLoaded(event)
  detailLoaded()
}

/** 清除尚未触发的自动恢复定时器，避免切换记录或卸载后继续请求旧图片。 */
function clearImageRetry(): void {
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
}

/** 瞬时网络失败后按退避在后台恢复；离线或页面不可见时等待 online/visibility 事件。 */
function scheduleImageRetry(): void {
  if (retryTimer !== undefined || !element.value || document.visibilityState === 'hidden') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const delay = Math.min(30_000, 3_000 * 2 ** Math.min(retryAttempt, 4))
  retryAttempt += 1
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    if (element.value && failed.value) void loadPreview()
  }, delay)
}

function retryFailedImage(): void {
  if (!element.value || !failed.value || !retryableFailure) return
  void loadPreview()
}

function retryFailedImageWhenVisible(): void {
  if (document.visibilityState === 'visible') retryFailedImage()
}

/** 先绘制低清预览；高清图加载完成后仅用透明度交接像素，避免布局跳动。 */
async function loadPreview(): Promise<void> {
  const version = ++previewVersion
  clearImageRetry()
  failed.value = false
  retryableFailure = false
  try {
    let blob = await (props.loadImage ? props.loadImage(imageKey.value) : loadThumbnail(imageKey.value, props.record.file_hash || ''))
    if (props.showAnchors) {
      let source: HTMLCanvasElement | null = null, output: HTMLCanvasElement | null = null
      try {
        source = (await decodeImagePreview(blob)).canvas
        output = renderDocumentPreview(source, listDocumentData.value)
        blob = await new Promise<Blob>((resolve, reject) => output!.toBlob(value => value ? resolve(value) : reject(new Error('thumbnail_encode_failed')), 'image/png'))
      } finally { releaseCanvas(source); releaseCanvas(output) }
    }
    const url = props.loadImage
      ? await (await import('../../../../packages/image-processing/src')).previewObjectUrl(blob)
      : URL.createObjectURL(blob)
    if (version !== previewVersion) { URL.revokeObjectURL(url); return }
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = url
    retryAttempt = 0
  } catch (error) {
    if (version === previewVersion) {
      failed.value = true
      retryableFailure = isTransientRequestError(error)
      if (retryableFailure) scheduleImageRetry()
    }
  }
}

/** 高清详情图沿用现有队列，命中本地缓存后无需联网；版本变化时才重新下载。 */
async function loadDetailPreview(): Promise<void> {
  if (!canResolveDetail.value || detailRequested || !props.record.business_id || !props.record.updated_at) return
  detailRequested = true
  const version = ++detailVersion
  const record: InspirationDetailSeed = {
    business_id: props.record.business_id!,
    updated_at: props.record.updated_at!,
    image_key: props.record.image_key,
    file_hash: props.record.file_hash || null,
    data: props.record.data ?? {},
  }
  try {
    const pending = inspirationDetails.peek(inspirationDetailKey(record)) ?? preloadInspirationDetail(record)
    const prepared = await pending
    if (version !== detailVersion) return
    resolvedDocument.value = parseEditorDocument(prepared.record.data)
    detailReady.value = false
    detailUrl.value = prepared.image.src
    await nextTick()
    if (detailImage.value?.complete) detailLoaded()
  } catch {
    // 高清图失败时继续使用已显示的预览图；点击详情仍会沿统一错误流程重试。
  }
}

/** 只在接近视口时准备高清图，避免初次列表为所有屏幕外图片同时占用解码资源。 */
function observeDetail(): void {
  detailObserver?.disconnect()
  if (!canResolveDetail.value || !element.value) return
  if (typeof IntersectionObserver === 'undefined') { void loadDetailPreview(); return }
  detailObserver = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    detailObserver?.disconnect()
    void loadDetailPreview()
  }, { rootMargin: '320px 0px' })
  detailObserver.observe(element.value)
}

/** 释放屏幕外大图的对象地址与解码结果，保留有界缓存中的原图 Blob 供再次进入视口时恢复。 */
function releaseHighResolution(): void {
  highResVersion += 1
  highResRequested = false
  highResFallbackTried = false
  highResFailed = false
  highResBytes = null
  highResReady.value = false
  if (highResUrl.value) {
    URL.revokeObjectURL(highResUrl.value)
    highResUrl.value = null
  }
}

/** 用原图对象地址替换缩略图上层的清晰图，保留缩略图作为解码前的占位。 */
function useHighResUrl(url: string | null): void {
  if (highResUrl.value) URL.revokeObjectURL(highResUrl.value)
  highResUrl.value = url
  highResReady.value = false
}

/**
 * 仅在显示框需要更多像素且图片接近视口时下载原图。
 * 原图仍走共享高清缓存与有界并发，不把整个图库的原图同时拉进页面；
 * 原图成功显示前继续使用缩略图，不出现空白。
 */
async function loadHighResolution(): Promise<void> {
  if (!props.adaptiveResolution || !element.value || highResRequested || highResFailed || highResUrl.value) return
  highResRequested = true
  highResFallbackTried = false
  const version = ++highResVersion
  const key = imageKey.value
  const fileVersion = inspirationImageVersion({
    file_hash: props.record.file_hash ?? null,
    image_key: key,
    updated_at: props.record.updated_at || '',
  })
  try {
    const blob = await loadDetailImage(key, fileVersion)
    if (version !== highResVersion || !element.value) return
    highResBytes = blob
    useHighResUrl(URL.createObjectURL(blob))
  } catch {
    if (version === highResVersion) {
      highResRequested = false
      highResFailed = true
    }
  }
}

function highResImageLoaded(): void {
  if (highResUrl.value) highResReady.value = true
}

/**
 * 浏览器无法直接解码原图（如 HEIC/AVIF）时使用既有兼容解码链路，
 * 以最长边 1800px 的 JPEG 预览替换，仍明显清晰于 384px 缩略图；
 * 第二次失败则撤下大图层并继续保留缩略图，不显示破图。
 */
async function highResImageFailed(): Promise<void> {
  if (!highResUrl.value) return
  if (highResFallbackTried || !highResBytes) {
    highResReady.value = false
    useHighResUrl(null)
    highResFailed = true
    return
  }
  highResFallbackTried = true
  const version = highResVersion
  const blob = highResBytes
  try {
    const { previewObjectUrl } = await import('../../../../packages/image-processing/src')
    const url = await previewObjectUrl(blob, 1800)
    if (version !== highResVersion) { URL.revokeObjectURL(url); return }
    highResBytes = null
    useHighResUrl(url)
  } catch {
    if (version === highResVersion) {
      highResReady.value = false
      useHighResUrl(null)
      highResFailed = true
    }
  }
}

function resetImages(): void {
  clearImageRetry()
  releaseHighResolution()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = null
  detailUrl.value = null
  previewReady.value = false
  detailReady.value = false
  imageSize.value = { width: 0, height: 0 }
  resolvedDocument.value = null
  detailRequested = false
  retryAttempt = 0
  retryableFailure = false
  detailVersion += 1
}

watch(() => `${imageKey.value}:${props.record.file_hash || ''}:${props.record.updated_at || ''}:${props.detailTransition ? JSON.stringify(listDocumentData.value) : ''}`, () => {
  resetImages()
  if (element.value) {
    void loadPreview().finally(observeDetail)
    // 记录切换时大图格可能仍超过缩略图分辨率；尺寸依赖未变化也要为新记录重新请求原图。
    if (props.adaptiveResolution && isNearViewport.value && displayNeedsOriginal.value) void loadHighResolution()
  }
})

// 大图格只在“确实需要原图像素”且“接近视口”时请求原图；离开视口立即释放，避免整库大图常驻内存。
watch([displayNeedsOriginal, isNearViewport], ([needsOriginal, near]) => {
  if (!props.adaptiveResolution) return
  if (!near) { releaseHighResolution(); return }
  if (needsOriginal) void loadHighResolution()
})

onMounted(() => {
  window.addEventListener('online', retryFailedImage)
  document.addEventListener('visibilitychange', retryFailedImageWhenVisible)
  // 锚点需要真实显示尺寸；图库大图格需要在列数变化时重新判断是否换用原图。
  if (element.value && (props.showAnchors || props.adaptiveResolution)) {
    const measure = () => { frameSize.value = { width: element.value!.clientWidth, height: element.value!.clientHeight } }
    measure()
    resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(element.value)
  }
  if (element.value && props.adaptiveResolution) {
    if (typeof IntersectionObserver === 'undefined') {
      isNearViewport.value = true
    } else {
      resolutionObserver = new IntersectionObserver(entries => {
        const entry = entries[entries.length - 1]
        isNearViewport.value = Boolean(entry?.isIntersecting)
      }, { rootMargin: '320px 0px' })
      resolutionObserver.observe(element.value)
    }
  }
  void loadPreview().finally(observeDetail)
})

onBeforeUnmount(() => {
  clearImageRetry()
  window.removeEventListener('online', retryFailedImage)
  document.removeEventListener('visibilitychange', retryFailedImageWhenVisible)
  previewVersion += 1
  detailVersion += 1
  releaseHighResolution()
  resizeObserver?.disconnect()
  detailObserver?.disconnect()
  resolutionObserver?.disconnect()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})
</script>

<template>
  <div ref="element" class="thumbnail-frame" :class="{ 'has-detail': detailReady, 'fit-contain': props.fit === 'contain' }" :aria-label="imageLabel">
    <img v-if="previewUrl" class="thumbnail-image thumbnail-preview" :src="previewUrl" :alt="imageName" loading="eager" decoding="async" draggable="false" @load="previewImageLoaded" />
    <img v-if="detailUrl" ref="detailImage" class="thumbnail-image thumbnail-detail" :class="{ ready: detailReady }" :src="detailUrl" :alt="imageName" loading="eager" decoding="async" draggable="false" @load="detailImageLoaded" />
    <img v-if="highResUrl" class="thumbnail-image thumbnail-highres" :class="{ ready: highResReady }" :src="highResUrl" :alt="imageName" loading="eager" decoding="async" draggable="false" @load="highResImageLoaded" @error="highResImageFailed" />
    <span v-if="!previewReady && !detailReady && !highResReady && !failed" class="thumbnail-skeleton" aria-hidden="true"></span>
    <span v-if="failed && !previewUrl && !detailUrl && !highResUrl" class="thumbnail-state">{{ t('gallery.imageUnavailable') }}</span>
    <span
      v-for="anchor in anchors"
      :key="anchor.id"
      class="thumbnail-anchor"
      :style="anchor.style"
      :title="anchor.title"
    >
      <ImageAnchorMarker />
      <span class="thumbnail-anchor-title">{{ anchor.title }}</span>
    </span>
  </div>
</template>

<style scoped>
.thumbnail-image { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; object-fit: cover; -webkit-user-drag: none; }
.thumbnail-frame.fit-contain .thumbnail-image { object-fit: contain; }
.thumbnail-preview { opacity: 1; transition: opacity 420ms ease; }
.thumbnail-detail { opacity: 0; transform: scale(1.008); transition: opacity 420ms ease, transform 520ms ease; }
.thumbnail-detail.ready { opacity: 1; transform: scale(1); }
.thumbnail-frame.has-detail .thumbnail-preview { opacity: 0; }
.thumbnail-highres { z-index: 2; opacity: 0; transition: opacity 420ms ease; }
.thumbnail-highres.ready { opacity: 1; }
.thumbnail-skeleton { position: absolute; z-index: 0; inset: 0; overflow: hidden; background: var(--surface-muted); }
.thumbnail-skeleton::after { position: absolute; inset: 0; background: linear-gradient(100deg, transparent 20%, color-mix(in srgb, var(--ink) 10%, transparent) 45%, transparent 70%); content: ''; transform: translateX(-100%); animation: thumbnail-skeleton-shimmer 1.4s ease-in-out infinite; }
@keyframes thumbnail-skeleton-shimmer { to { transform: translateX(100%); } }
.thumbnail-state { position: relative; z-index: 2; }
.thumbnail-anchor { position: absolute; z-index: 3; width: 0; height: 0; pointer-events: none; }
.thumbnail-anchor-title {
  position: absolute;
  bottom: 0;
  left: 0;
  width: max-content;
  max-width: var(--thumbnail-anchor-note-width, 120px);
  color: #fff;
  font-size: calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1));
  font-weight: 500;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-shadow: 0 1px 2px rgb(0 0 0 / 55%);
}
.thumbnail-anchor-title::after {
  position: absolute;
  right: 0;
  bottom: -1px;
  left: 0;
  height: max(1px, calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * .10));
  border-radius: 999px;
  background: #f3e600;
  box-shadow: 0 1px 3px rgb(0 0 0 / 28%);
  content: '';
}
@media (prefers-reduced-motion: reduce) {
  .thumbnail-preview, .thumbnail-detail, .thumbnail-highres { transition: none; }
  .thumbnail-skeleton::after { animation: none; }
}
</style>
