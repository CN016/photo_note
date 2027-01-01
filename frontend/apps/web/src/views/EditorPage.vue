<script setup lang="ts">
import { inspirationImageVersion, loadDetailImage, loadManagedDetailImage, peekInspirationRecord, preloadInspirationDetail, takeDetailPreview, takeDetailRecord, type PreparedInspirationDetail } from '../images/detailImages'
import EditorToolSurface from '../components/EditorToolSurface.vue'
import ColorPaletteRing from '../components/ColorPaletteRing.vue'
import ImageAnchorMarker from '../components/ImageAnchorMarker.vue'
import { captureDetailImage, copyVisibleImage, detailImageReady, waitForMotionImagesRemoved } from '../motion/imageMotion'
import { waitForSharedOpenSettle } from '../motion/navigationMotion'
import { pagerSwipeDirection, SWIPE_AXIS_RATIO, SWIPE_DIRECTION_LOCK_PX, SWIPE_HELD_STILL_MS } from '../swipeSensitivity'
import {
  PINCH_FULLSCREEN_THRESHOLD, PINCH_RETURN_SCALE, fullscreenPinchFrame, panFullscreenFrame, pinchTargetScale, pinchZoomFrame,
  pointDistance, zoomFullscreenAt, type FullscreenFrame, type PinchFrame, type PinchPoints, type ZoomRect,
} from '../images/pinchZoom'
import ContentZoom from '../components/ContentZoom.vue'
import { createLongPress } from '../context-menu/longPress'
import { closeMenu } from '../context-menu/menu'
import { normalizeProjectScriptTemplateData } from '../projects/richText'
import { adjacentGalleryDetailID, appendGalleryDetailPage, clearGalleryDetailSequence, galleryDetailSequence, setGalleryDetailCurrent, type GalleryDetailSequence } from '../galleryDetailSequence'
import { friendlyExtra, formatMetadataValue as formatImageMetadataValue, rawMetadataValue, gpsMapUrl } from './imageMetadataDisplay'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { gsap } from 'gsap'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, type UploadFile } from 'element-plus'
import { ArrowLeft, ArrowRight, Check, Close, Crop, Delete, Download, FullScreen, MagicStick, Plus, RefreshLeft, RefreshRight, UploadFilled, MoreFilled, Aim, Operation, Document } from '@element-plus/icons-vue'
import { api as baseApi } from '../api/client'
import { ApiError, type InspirationImageMetadata, type InspirationRecord } from '../api/types'
import { useAnchorDisplayStore } from '../stores/anchorDisplay'
import { useAuthStore } from '../stores/auth'
import { exportFile, FileExportError, syncNativeDetailLayout } from '../platform'
import {
  ANCHOR_DESCRIPTION_BASE_FONT_SIZE, ANCHOR_LABEL_MARKER_OFFSET, ANCHOR_TITLE_BASE_FONT_SIZE,
  anchorLabelMaxWidth, anchorNoteLongestLine, anchorNoteTitle, hasAnchorNoteContent, splitAnchorNote,
} from './editorAnchorLayout'
import { UI_FONT_STACK } from '../uiFont'
import {
  DEFAULT_WATERMARK_SCALE, MAX_WATERMARK_SCALE, MIN_WATERMARK_SCALE,
  clampWatermarkPlacement, clampWatermarkScale, drawWatermark, watermarkPreviewFontSize, type WatermarkPlacement,
} from '../images/watermark'
import { drawDocumentAnchors } from '../images/imageAnchorExport'
import { exportSourceKey, hasExportVisualChanges, originalExportFormat } from '../images/exportImage'
import { detailNoteLines } from '../images/inspirationDetailCaption'
import {
  anchorToView, clampAnchorLabelScale, createEditorDocument, cropOnRotatedCanvas, DocumentHistory, parseEditorDocument, viewSelectionToSourceRect,
  viewToSource, type EditorDocument, type ImageAnchor, type NormalizedRect,
} from '../../../../packages/editor-core/src'
import {
  analyzeImageColors, decodeImageForExport, decodeImagePreview, isColorAnalysis, makeWorkingJpeg, releaseCanvas, renderDocumentPreview,
  readInspirationImageMetadata, type ColorAnalysis,
} from '../../../../packages/image-processing/src'

type TransformAction = 'rotate' | 'crop' | 'reset'
type RGBChannel = 'red' | 'green' | 'blue'
interface AnchorDraft { id: string | null; x: number; y: number; note: string; label_scale?: number }
interface AnchorMoveDraft { anchorId: string; pointerId: number; startX: number; startY: number; viewX: number; viewY: number; x: number; y: number; moved: boolean }
interface AnchorLabelResizeDraft { anchorId: string; pointerId: number; startX: number; startY: number; startScale: number; scale: number }
interface WatermarkMoveDraft { pointerId: number; startX: number; startY: number; viewX: number; viewY: number }
/** 详情单指左右滑动状态：先判定横向/纵向，纵向滚动与第二指加入都立即取消。 */
interface DetailSwipeGesture { identifier: number; startX: number; startY: number; axis: 'x' | 'y' | null; lastX: number; lastTime: number; velocity: number }
/** 相邻页预览中的锚点视图；字体和标签宽度算法与当前实时画布完全一致。 */
interface DetailPreviewAnchorView {
  id: string
  index: number
  title: string
  description: string
  left: string
  top: string
  labelScale: number
  labelMaxWidth: string
}
interface DetailPreviewView { frameStyle: Record<string, string>; anchors: DetailPreviewAnchorView[] }
/** 相邻说明页的静态内容；当前页仍直接读取可编辑记录，避免模板 ref 落入 v-for。 */
interface DetailCaptionPreview { noteLines: string[]; tags: string[] }
/** 全屏查看里的单指平移或双指缩放；两种手势都保留用户选择的位置和比例。 */
type FullscreenGesture =
  | { mode: 'pan'; startX: number; startY: number; startFrame: FullscreenFrame; moved: boolean; startedAt: number }
  | { mode: 'pinch'; start: PinchPoints; startFrame: FullscreenFrame; lastFrame: FullscreenFrame; startedAt: number }

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const anchorDisplayStore = useAnchorDisplayStore()
const auth = useAuthStore()
const itemId = computed(() => typeof route.params.id === 'string' ? route.params.id : '')
const detailScope = computed(() => `${auth.sessionID}:${auth.orgid}:${auth.sessionVersion}:${auth.user?.business_id ?? ''}`)
const managementMode = computed(() => route.name === 'organization-edit-inspiration' || route.name === 'platform-edit-inspiration')
const managementOrgID = computed(() => route.name === 'platform-edit-inspiration' ? Number(route.query.orgid) : undefined)
/** 管理模式走独立授权接口，后端从原记录取得创建者，普通用户入口始终保持私有语义。 */
const api = {
  ...baseApi,
  inspiration: (id: string) => managementMode.value ? baseApi.managementInspiration(id, managementOrgID.value) : baseApi.inspiration(id),
  // 普通详情与列表预取统一使用内容版本，历史记录缺少 file_hash 时也能命中同一份工作图缓存。
  download: (key: string) => managementMode.value ? loadManagedDetailImage(itemId.value, key, managementOrgID.value) : loadDetailImage(key, record.value ? inspirationImageVersion(record.value) : ''),
  updateInspiration: (id: string, data: Record<string, unknown>, imageMetadata?: import('../api/types').InspirationImageMetadata) => managementMode.value
    ? baseApi.managementSaveInspiration(id, { data, ...(imageMetadata ? { image_metadata: imageMetadata } : {}) }, managementOrgID.value)
    : baseApi.updateInspiration(id, data, imageMetadata),
  updateInspirationTags: (id: string, names: string[]) => managementMode.value ? baseApi.managementSaveInspiration(id, { tag_names: names }, managementOrgID.value) : baseApi.updateInspirationTags(id, names),
  deleteInspiration: (id: string) => managementMode.value ? baseApi.managementDeleteInspiration(id, managementOrgID.value) : baseApi.deleteInspiration(id),
}
const isExisting = computed(() => itemId.value.length > 0)
const isEditing = ref(false)
/**
 * Android 只读详情把图片顶部延伸到状态栏后方，编辑页保持原系统栏避让。
 * 路由名称变化时立即退出，避免下一页在离场动画期间短暂顶到状态栏。
 */
watch([isExisting, isEditing], ([existing, editing]) => {
  void syncNativeDetailLayout(existing && !editing)
}, { immediate: true })
watch(() => route.name, name => {
  if (!['edit-inspiration', 'organization-edit-inspiration', 'platform-edit-inspiration'].includes(String(name))) {
    void syncNativeDetailLayout(false)
  }
})
/** 从策划图片块进入时通过 returnTo 返回原策划；只接受站内 /projects/ 路径，其余继续回灵感库。 */
const detailBackTarget = computed(() => {
  const returnTo = route.query.returnTo
  if (typeof returnTo === 'string' && returnTo.startsWith('/projects/') && !returnTo.includes('//') && !returnTo.includes('..')) return returnTo
  return '/inspirations'
})
/** 从策划图片块进入时优先后退到历史中的原策划页，避免返回按钮在栈里再压入一份策划记录。 */
function onDetailBackClick(event: MouseEvent): void {
  if (route.query.returnTo && window.history.state?.back === detailBackTarget.value) {
    event.preventDefault()
    router.back()
    return
  }
  // 图库来源的详情横向切换都使用 replace，历史中直接上一页仍是图库；返回时回退而非再压入一份列表。
  if (!route.query.returnTo && window.history.state?.back === '/inspirations') {
    event.preventDefault()
    router.back()
  }
}
// 属性和工具按需打开，不把拍摄参数、标签与编辑控件堆在图片下方。
// 详情态属性面板同时写入 ?panel=properties，直接打开该地址时首帧就恢复面板。
const toolPanel = ref<'properties' | 'anchors' | 'adjust' | 'note' | null>(
  route.query.panel === 'properties' && typeof route.params.id === 'string' ? 'properties' : null,
)
const tagPickerOpen = ref(false)
const detailTagQuery = ref('')
const toolAnchor = shallowRef<HTMLElement>()
const noteText = computed(() => typeof documentData.value.image_note === 'string' ? documentData.value.image_note : '')
const noteDraft = ref('')
const noteEditing = ref(false)
const noteSaving = ref(false)
const notePersisted = ref('')
const noteInput = ref<{ focus: () => void } | null>(null)
/** 图片备注沿用文档扩展JSON和已有保存接口；详情态直接输入，新图和显式编辑态仍进入撤销历史。 */
function updateImageNote(value: string | number) { commit({ ...documentData.value, image_note: String(value).slice(0, 500) }) }
/**
 * 详情态属性面板同步到 ?panel=properties。
 *
 * 打开时新增一条历史记录，Android 返回键或浏览器后退会先回到不带参数的图片详情；
 * 关闭时若能确认是我们刚新增的记录，就直接后退移除它，避免留下重复的详情步骤。
 * 直接打开带参数的地址（没有可后退的详情记录）时才用替换方式清理参数。
 * 编辑态和新建态不写 URL，避免与未保存修改确认、上传流程互相抢占后退行为。
 */
let propertiesHistoryEntry = false
function syncPropertiesQuery(active: boolean): void {
  if (!isExisting.value || isEditing.value) return
  const current = route.query.panel === 'properties'
  if (active === current) return
  if (active) {
    propertiesHistoryEntry = true
    void router.push({ query: { ...route.query, panel: 'properties' } })
    return
  }
  const canStepBack = propertiesHistoryEntry && Boolean(window.history.state?.back)
  propertiesHistoryEntry = false
  const query = { ...route.query }
  delete query.panel
  if (canStepBack) router.back()
  else void router.replace({ query })
}

/** 参数浮层不阻挡画布；锚点一键进入编辑和点按添加状态。 */
function openTool(panel: 'anchors' | 'adjust' | 'note', event: MouseEvent) {
  toolAnchor.value = event.currentTarget as HTMLElement
  syncPropertiesQuery(false)
  if (!isEditing.value) beginEditing()
  if (panel === 'anchors') { anchorMode.value = true; cropMode.value = false }
  else anchorMode.value = false
  toolPanel.value = toolPanel.value === panel ? null : panel
}
/** 右上角属性面板与按钮共用同一个锚定玻璃浮层，避免再弹出独立模态框。 */
function openProperties(event: MouseEvent) {
  toolAnchor.value = event.currentTarget as HTMLElement
  const willOpen = toolPanel.value !== 'properties'
  if (isExisting.value && !isEditing.value) {
    syncPropertiesQuery(willOpen)
    toolPanel.value = willOpen ? 'properties' : null
    return
  }
  toolPanel.value = willOpen ? 'properties' : null
}
/** 点击浮层外部或工具关闭时清理面板状态，同时移除属性面板的URL记录。 */
function closeToolPanel(panel: string): void {
  if (toolPanel.value !== panel) return
  toolPanel.value = null
  if (panel === 'properties') syncPropertiesQuery(false)
}
const toolTitle = computed(() => t(toolPanel.value === 'properties' ? 'editor.metadataPanelTitle' : toolPanel.value === 'anchors' ? 'editor.toolbarAnchors' : toolPanel.value === 'note' ? 'editor.imageNote' : 'editor.adjust'))
/** 锚点添加需要回到画布接收点击，先关闭工具浮窗，保留当前编辑状态。 */
function toggleAnchorTool() { anchorMode.value = !anchorMode.value; syncPropertiesQuery(false); toolPanel.value = null }

/** 地址栏面板状态是详情态的单一来源：系统返回后同步收起浮层。 */
watch(() => route.query.panel, value => {
  if (!isExisting.value || isEditing.value) return
  if (value === 'properties') {
    toolPanel.value = 'properties'
    return
  }
  // 后退已经消费掉我们新增的记录；后续关闭不应再触发一次历史后退。
  propertiesHistoryEntry = false
  if (toolPanel.value === 'properties') toolPanel.value = null
})

let anchorEditorScrollSnapshot: { left: number; top: number } | null = null
let anchorEditorScrollRestoreTimers: number[] = []

/** 可视视口变化时同步键盘占位；小输入条使用固定定位，但不会被软键盘盖住。 */
function updateAnchorEditorViewport(): void {
  cancelAnimationFrame(anchorEditorViewportFrame)
  anchorEditorViewportFrame = requestAnimationFrame(() => {
    const viewport = window.visualViewport
    const keyboardBottom = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
    document.documentElement.style.setProperty('--anchor-keyboard-bottom', `${keyboardBottom}px`)
  })
}

function startAnchorEditorViewportTracking(): void {
  if (anchorEditorTracking) return
  anchorEditorTracking = true
  window.visualViewport?.addEventListener('resize', updateAnchorEditorViewport)
  window.visualViewport?.addEventListener('scroll', updateAnchorEditorViewport)
  window.addEventListener('resize', updateAnchorEditorViewport)
  updateAnchorEditorViewport()
}

function stopAnchorEditorViewportTracking(): void {
  if (anchorEditorTracking) {
    anchorEditorTracking = false
    window.visualViewport?.removeEventListener('resize', updateAnchorEditorViewport)
    window.visualViewport?.removeEventListener('scroll', updateAnchorEditorViewport)
    window.removeEventListener('resize', updateAnchorEditorViewport)
  }
  cancelAnimationFrame(anchorEditorViewportFrame)
  document.documentElement.style.removeProperty('--anchor-keyboard-bottom')
}

/** 清理锚点编辑期间延后执行的滚动恢复，避免旧编辑状态干扰下一次点击。 */
function clearAnchorEditorScrollRestore(): void {
  for (const timer of anchorEditorScrollRestoreTimers) window.clearTimeout(timer)
  anchorEditorScrollRestoreTimers = []
}

/**
 * 记录打开编辑条前的页面滚动位置。
 *
 * 移动端 WebView 聚焦固定输入条时可能自动滚动文档，软键盘收起时又不会完全复原。
 * 锚点编辑期间以当前图片位置为准记录快照，关闭后分阶段恢复，避免图片随键盘上移。
 */
function captureAnchorEditorScroll(): void {
  clearAnchorEditorScrollRestore()
  anchorEditorScrollSnapshot = { left: window.scrollX, top: window.scrollY }
}

/** 恢复锚点编辑前的滚动位置；延迟补一次以覆盖移动端软键盘收起后的视口回调。 */
function restoreAnchorEditorScroll(): void {
  const snapshot = anchorEditorScrollSnapshot
  if (!snapshot) return
  clearAnchorEditorScrollRestore()
  const restore = () => window.scrollTo(snapshot.left, snapshot.top)
  restore()
  requestAnimationFrame(restore)
  anchorEditorScrollRestoreTimers = [80, 180, 360].map(delay => window.setTimeout(restore, delay))
}

const editSnapshot = ref('')
const documentData = ref<EditorDocument>(createEditorDocument())
const sourceCanvas = shallowRef<HTMLCanvasElement | null>(null)
const loadedImageBlob = shallowRef<Blob | null>(null)
const loadedImageKey = ref('')
const previewCanvas = ref<HTMLCanvasElement | null>(null)
const backdropCanvas = ref<HTMLCanvasElement | null>(null)
const stageBox = ref<HTMLElement | null>(null)
const zoomLayer = ref<HTMLElement | null>(null)
const zoomShell = ref<HTMLElement | null>(null)
const zoomCanvas = ref<HTMLCanvasElement | null>(null)
const zoomCloseButton = ref<HTMLButtonElement | null>(null)
const zoomActive = ref(false)
const zoomFullscreen = ref(false)
const record = shallowRef<InspirationRecord | null>(null)
const imageFile = shallowRef<File | null>(null)
const imageMetadata = shallowRef<InspirationImageMetadata | null>(null)
const filename = ref('')
const imageReady = ref(false)
const downsampled = ref(false)
const loading = ref(false)
const saving = ref(false)
const busyPhase = ref('')
const error = ref('')
const status = ref('')
const tagNames = ref<string[]>([])
const tagOptions = ref<string[]>([])
const tagOptionsLoading = ref(false)
const tagSaving = ref(false)
const tagSearchError = ref('')
const tagSaveError = ref('')
const tagSaveStatus = ref('')
const colorAnalysis = ref<ColorAnalysis | null>(null)
const colorAnalysisError = ref('')
const colorAnalysisSaving = ref(false)
const anchorMode = ref(false)
const cropMode = ref(false)
const anchorSaving = ref(false)
const transformDialog = ref<TransformAction | null>(null)
const anchorEditorOpen = ref(false)
const anchorDraft = ref<AnchorDraft | null>(null)
const anchorEditorInput = ref<{ focus: () => void } | null>(null)
const movingAnchor = ref<AnchorMoveDraft | null>(null)
/** 拖动锚点标签右下角时只预览倍率，指针抬起后才写入文档和历史。 */
const resizingAnchor = ref<AnchorLabelResizeDraft | null>(null)
/** 水印只在详情态临时存在，不写入图片文档；导出成功后自动退出。 */
const watermarkMode = ref(false)
const watermarkDraft = ref<WatermarkPlacement | null>(null)
const watermarkMoving = ref<WatermarkMoveDraft | null>(null)
const exportingImage = ref(false)
/** 删除请求进行中时阻止重复确认与重复提交；成功后页面离开，按钮无需恢复。 */
const deletingDetailImage = ref(false)
const detailImageMenuOpen = ref(false)
const detailImageMenuSheet = ref<HTMLElement | null>(null)
const pressedDetailTag = ref('')
const historyRevision = ref(0)
const cropSelection = ref<NormalizedRect | null>(null)
const fitBox = ref({ width: 0, height: 0 })
let history: DocumentHistory | null = null
let frameRequest = 0
let decodeVersion = 0
let uploadSourceKey = ''
let uploadWorkKey = ''
let rgbBefore: string | null = null
let resizeObserver: ResizeObserver | null = null
let selectionStart: { x: number; y: number } | null = null
let colorWritePromise: Promise<void> | null = null
let tagWritePromise: Promise<void> | null = null
let tagSearchTimer: number | undefined
let noteSaveTimer: number | undefined
let tagSearchVersion = 0
let suppressAnchorClick = false
let suppressPreviewClick = false
let detailImageDeleted = false
let noteSavePromise: Promise<boolean> | null = null
let detailWriteChain: Promise<unknown> = Promise.resolve()
let detailLocalRevision = 0
let zoomOrigin: ZoomRect | null = null
let zoomStart: PinchPoints | null = null
let zoomLastFrame: PinchFrame | null = null
let zoomSettledFrame: PinchFrame | null = null
let zoomViewFrame: FullscreenFrame | null = null
let fullscreenGesture: FullscreenGesture | null = null
let mouseGesture: { startX: number; startY: number; startFrame: FullscreenFrame; moved: boolean } | null = null
let zoomClickSuppressed = false
let zoomClickTimer: ReturnType<typeof setTimeout> | undefined
let zoomClosing = false
let previousBodyOverflow = ''
let anchorEditorTracking = false
let anchorEditorViewportFrame = 0
const detailTagLongPress = createLongPress(() => {
  const name = pressedDetailTag.value
  if (name) void removeDetailTag(name)
})
const detailImageLongPress = createLongPress(() => {
  if (!isExisting.value || isEditing.value || watermarkMode.value || anchorEditorOpen.value) return
  suppressPreviewClick = true
  detailImageMenuOpen.value = true
})
/** 图库来源滑动序列；只有 history.state 的 token 与当前账号/空间同时匹配才启用。 */
const baseDetailSequence = ref<GalleryDetailSequence | null>(null)
const activeDetailSequence = computed(() => {
  const value = baseDetailSequence.value
  return value && value.ids.includes(itemId.value) ? value : null
})
const detailSwipeLoading = ref(false)
let detailSwipeGesture: DetailSwipeGesture | null = null
let swipeClickTimer: ReturnType<typeof setTimeout> | undefined
/** r48 图片翻页：与策划脚本翻页一致的页间距、时长、阈值与轨道状态。 */
const DETAIL_PAGE_GAP = 12
const DETAIL_PAGE_TRANSITION_MS = 320
/** 横向方向锁定距离；轻轻短划超过该距离就开始跟手，松手阈值由共享灵敏度函数判断。 */
const DETAIL_SWIPE_MIN_START = SWIPE_DIRECTION_LOCK_PX
/** 详情背景向外扩展的像素；CSS 与画布裁切必须共用这一数值，避免当前页和相邻预览裁切比例不同。 */
const DETAIL_BACKDROP_INSET = 44
const detailStageViewport = ref<HTMLElement | null>(null)
const detailPageWidth = ref(0)
/** 仅在拖动/过渡/交接期间展开轨道并挂载相邻图片预览；静止时 DOM 仍只有当前这张图。 */
const detailPagerExpanded = ref(false)
const detailPagerDragging = ref(false)
const detailPagerAnimate = ref(true)
const detailPagerOffset = ref(0)
const detailPagerTurning = ref(false)
/** 路由已切到目标图片、但新图尚未绘制完成时，用目标页预览图覆盖舞台，避免滑到一半变黑/闪回。 */
const detailPagerHandoff = ref(false)
/** 相邻图片的 1600px 预览（来自图库预取队列）；只保留当前相邻与交接目标，离开详情即释放引用。 */
const detailPreviews = ref<Record<string, PreparedInspirationDetail>>({})
let detailTurnDelta: -1 | 0 | 1 = 0
let detailTurnTimer: ReturnType<typeof setTimeout> | undefined
let detailViewportObserver: ResizeObserver | null = null
let detailHandoffFrame = 0
let detailPagePrefetching = false
let detailHandoffToken = 0
let detailNeighborTimer: number | undefined
let detailNeighborIdle: number | undefined
let detailNeighborVersion = 0

/** 详情页只展示已采集到的属性；元数据中的空值不会占据面板空间。 */
const imageMetadataSections = computed(() => {
  const metadata = record.value?.image_metadata
  if (!metadata) return []
  const sections = [
    { title: t('editor.metadataImageGroup'), fields: [
      ['image_id', 'editor.metadataImageId'], ['source_file_size', 'editor.metadataSourceFileSize'],
      ['source_last_modified_at', 'editor.metadataSourceLastModified'], ['image_width', 'editor.metadataWidth'],
      ['image_height', 'editor.metadataHeight'], ['horizontal_resolution_dpi', 'editor.metadataHorizontalResolution'],
      ['vertical_resolution_dpi', 'editor.metadataVerticalResolution'], ['bit_depth', 'editor.metadataBitDepth'],
      ['color_space', 'editor.metadataColorSpace'], ['compression', 'editor.metadataCompression'],
    ] },
    { title: t('editor.metadataDescriptionGroup'), fields: [
      ['title', 'editor.metadataTitle'], ['subject', 'editor.metadataSubject'], ['rating', 'editor.metadataRating'],
      ['tags', 'editor.metadataTags'], ['author', 'editor.metadataAuthor'], ['comments', 'editor.metadataComments'],
      ['copyright', 'editor.metadataCopyright'], ['software', 'editor.metadataSoftware'], ['date_acquired', 'editor.metadataDateAcquired'],
    ] },
    { title: t('editor.metadataCameraGroup'), fields: [
      ['camera_make', 'editor.metadataCameraMake'], ['camera_model', 'editor.metadataCameraModel'], ['camera_serial_number', 'editor.metadataCameraSerial'],
      ['date_time_original', 'editor.metadataDateTimeOriginal'], ['date_time_digitized', 'editor.metadataDateTimeDigitized'],
    ] },
    { title: t('editor.metadataLensGroup'), fields: [
      ['lens_make', 'editor.metadataLensMake'], ['lens_model', 'editor.metadataLensModel'], ['lens_serial_number', 'editor.metadataLensSerial'],
      ['flash_make', 'editor.metadataFlashMake'], ['flash_model', 'editor.metadataFlashModel'], ['flash_serial_number', 'editor.metadataFlashSerial'],
      ['aperture_f_number', 'editor.metadataAperture'], ['maximum_aperture_f_number', 'editor.metadataMaximumAperture'], ['exposure_time_seconds', 'editor.metadataExposureTime'],
      ['iso_speed', 'editor.metadataIso'], ['exposure_compensation_ev', 'editor.metadataExposureCompensation'],
      ['exposure_program', 'editor.metadataExposureProgram'], ['flash_fired', 'editor.metadataFlashFired'], ['flash_mode', 'editor.metadataFlashMode'],
      ['flash_energy_bcps', 'editor.metadataFlashEnergy'],
      ['focal_length_mm', 'editor.metadataFocalLength'], ['focal_length_35mm_mm', 'editor.metadataFocalLength35mm'],
      ['subject_distance_m', 'editor.metadataSubjectDistance'], ['metering_mode', 'editor.metadataMeteringMode'],
      ['light_source', 'editor.metadataLightSource'], ['white_balance', 'editor.metadataWhiteBalance'],
      ['contrast', 'editor.metadataContrast'], ['brightness_ev', 'editor.metadataBrightness'], ['saturation', 'editor.metadataSaturation'],
      ['sharpness', 'editor.metadataSharpness'], ['digital_zoom_ratio', 'editor.metadataDigitalZoom'],
      ['compression_bits_per_pixel', 'editor.metadataCompressionBits'], ['exif_version', 'editor.metadataExifVersion'],
    ] },
    { title: t('editor.metadataGpsGroup'), fields: [
      ['gps_latitude', 'editor.metadataGpsLatitude'], ['gps_longitude', 'editor.metadataGpsLongitude'],
      ['gps_altitude_m', 'editor.metadataGpsAltitude'], ['gps_timestamp', 'editor.metadataGpsTimestamp'],
    ] },
  ]
  const additional = friendlyExtra(metadata.extra ?? {}, t, locale.value)
  const mapped = sections.map(section => ({
    ...section,
    rows: section.fields.flatMap(([key, label]) => {
      const value = metadata[key as keyof InspirationImageMetadata]
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return []
      return [{ key, label: t(label), value: formatMetadataValue(key, value) }]
    }),
  })).filter(section => section.rows.length > 0)
  if (additional.length) mapped.push({ title: t('editor.metadataAdditionalGroup'), fields: [], rows: additional })
  return mapped
})
const imageMetadataExtraEntries = computed(() => Object.entries(record.value?.image_metadata?.extra ?? {})
  .sort(([left], [right]) => left.localeCompare(right))
  .map(([key, value]) => ({ key, value: rawMetadataValue(value), complex: typeof value === 'object' || rawMetadataValue(value).length > 100 })))
const imageGpsMapUrl = computed(() => gpsMapUrl(record.value?.image_metadata?.gps_latitude, record.value?.image_metadata?.gps_longitude))
const hasImageMetadata = computed(() => imageMetadataSections.value.length > 0 || imageMetadataExtraEntries.value.length > 0)

function formatMetadataValue(key: string, value: unknown): string {
  return formatImageMetadataValue(key, value, t, locale.value)
}

const canUndo = computed(() => { historyRevision.value; return history?.canUndo ?? false })
const canRedo = computed(() => { historyRevision.value; return history?.canRedo ?? false })
const noteDirty = computed(() => noteDraft.value !== notePersisted.value)
/** 左右滑动只在图库来源的干净详情态启用；任何编辑、浮层、缩放、输入或请求中状态都先退出可滑动状态。 */
const canSwipeDetail = computed(() => isExisting.value && !managementMode.value && !route.query.returnTo
  && activeDetailSequence.value !== null
  && !isEditing.value && !loading.value && !saving.value && !exportingImage.value && !deletingDetailImage.value
  && !anchorSaving.value && !tagSaving.value && !colorAnalysisSaving.value && !noteSaving.value
  && !noteEditing.value && !noteDirty.value
  && !toolPanel.value && !tagPickerOpen.value && !anchorEditorOpen.value
  && !cropMode.value && !anchorMode.value && !watermarkMode.value
  && !zoomActive.value && !zoomFullscreen.value && !detailImageMenuOpen.value
  && !transformDialog.value && !movingAnchor.value && !resizingAnchor.value
  && !detailSwipeLoading.value && !error.value)
/** 当前展开的图片页：仅当翻页轨道展开时加入上一张/下一张；每页带预取预览（当前页为实时画布）。 */
const detailPagerPages = computed(() => {
  const id = itemId.value
  const sequence = activeDetailSequence.value
  if (!detailPagerExpanded.value || !sequence) return [{ id, preview: detailPreviews.value[id] ?? null }]
  const prev = adjacentGalleryDetailID(sequence.ids, id, -1)
  const next = adjacentGalleryDetailID(sequence.ids, id, 1)
  const pages: { id: string; preview: PreparedInspirationDetail | null }[] = []
  if (prev) pages.push({ id: prev, preview: detailPreviews.value[prev] ?? null })
  pages.push({ id, preview: detailPreviews.value[id] ?? null })
  if (next) pages.push({ id: next, preview: detailPreviews.value[next] ?? null })
  return pages
})
/** 模板按上一张/当前/下一张显式渲染（避免 v-for 把实时画布的 ref 变成数组），这里给出两侧 id。 */
const detailPagerPrev = computed(() => {
  const sequence = activeDetailSequence.value
  return detailPagerExpanded.value && sequence ? adjacentGalleryDetailID(sequence.ids, itemId.value, -1) : ''
})
const detailPagerNext = computed(() => {
  const sequence = activeDetailSequence.value
  return detailPagerExpanded.value && sequence ? adjacentGalleryDetailID(sequence.ids, itemId.value, 1) : ''
})
const detailPagerIndex = computed(() => detailPagerPrev.value ? 1 : 0)
const detailTrackStyle = computed(() => ({
  transform: `translate3d(${-(detailPagerIndex.value * (detailPageWidth.value + DETAIL_PAGE_GAP)) + detailPagerOffset.value}px, 0, 0)`,
}))
const hasUnsavedChanges = computed(() => {
  if (editSnapshot.value === '') return false
  const documentChanged = JSON.stringify(documentData.value) !== editSnapshot.value
  const draft = anchorDraft.value
  const draftChanged = draft !== null && (draft.id === null
    ? draft.note.trim().length > 0
    : documentData.value.anchors.find(anchor => anchor.id === draft.id)?.note !== draft.note)
  return documentChanged || draftChanged || cropSelection.value !== null || !!transformDialog.value || !!movingAnchor.value?.moved
})
const displayDimensions = computed(() => {
  const source = sourceCanvas.value
  if (!source) return { width: 0, height: 0 }
  const rotatedWidth = documentData.value.rotation === 90 || documentData.value.rotation === 270 ? source.height : source.width
  const rotatedHeight = documentData.value.rotation === 90 || documentData.value.rotation === 270 ? source.width : source.height
  const crop = cropOnRotatedCanvas(documentData.value)
  const width = Math.max(1, Math.round(rotatedWidth * crop.width))
  const height = Math.max(1, Math.round(rotatedHeight * crop.height))
  // 只读详情至少让图片的长边或宽边贴住渲染框；编辑态仍预留锚点触控区。
  const detailInset = isExisting.value && !isEditing.value ? 0 : 48
  const availableWidth = Math.max(1, fitBox.value.width - detailInset)
  const availableHeight = Math.max(1, fitBox.value.height - detailInset)
  const scale = Math.min(1, availableWidth / width || 1, availableHeight / height || 1)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
})
const anchorDisplayStyle = computed<Record<string, string>>(() => {
  const scale = anchorDisplayStore.size / 100
  return {
    // 标题略大于描述，形成参考图里的“标题 + 小号说明”层次。
    '--anchor-title-font-size': `${ANCHOR_TITLE_BASE_FONT_SIZE * scale}px`,
    '--anchor-desc-font-size': `${ANCHOR_DESCRIPTION_BASE_FONT_SIZE * scale}px`,
    '--anchor-index-size': `${21 * scale}px`,
    '--anchor-index-font-size': `${9 * scale}px`,
    '--anchor-note-font-size': `${11 * scale}px`,
  }
})
const visibleAnchors = computed(() => documentData.value.anchors.flatMap((anchor, index) => {
  const draft = movingAnchor.value?.anchorId === anchor.id ? movingAnchor.value : null
  const displayAnchor = draft ? { ...anchor, x: draft.x, y: draft.y } : anchor
  const position = anchorToView(displayAnchor, documentData.value)
  if (!position.visible) return []
  const width = Math.max(1, displayDimensions.value.width)
  const scale = anchorDisplayStore.size / 100
  // 拖动文字块右下角期间使用临时倍率，指针抬起后才提交，避免连续拖动写入大量历史。
  const resizing = resizingAnchor.value?.anchorId === anchor.id ? resizingAnchor.value.scale : undefined
  const labelScale = clampAnchorLabelScale(resizing ?? anchor.label_scale ?? 1)
  const availableRight = (1 - position.x) * width - ANCHOR_LABEL_MARKER_OFFSET * scale
  const { title, description } = splitAnchorNote(anchor.note)
  return [{
    ...displayAnchor,
    index,
    title,
    description,
    // 文字块始终从锚点位置向右展开；空间不足时靠自动换行适配，不再跳到左侧。
    labelScale,
    labelMaxWidth: `${anchorLabelMaxWidth(anchorNoteLongestLine(anchor.note), availableRight, scale, labelScale)}px`,
    left: `${position.x * 100}%`,
    top: `${position.y * 100}%`,
  }]
}))

/** 预取图已按裁切与旋转输出最终预览，因此直接用预览像素尺寸在舞台内做 contain 适配。 */
function detailPreviewFrameSize(prepared: PreparedInspirationDetail): { width: number; height: number } {
  const naturalWidth = Math.max(1, prepared.image.naturalWidth || 1)
  const naturalHeight = Math.max(1, prepared.image.naturalHeight || 1)
  const stageWidth = Math.max(1, fitBox.value.width || detailPageWidth.value || 1)
  const stageHeight = Math.max(1, fitBox.value.height || stageWidth * 1.5)
  const scale = Math.min(1, stageWidth / naturalWidth, stageHeight / naturalHeight)
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  }
}

/** 从记录正文提取展示用备注行；解析失败时按空备注处理，不阻断翻页预览。 */
function detailRecordNoteLines(source: InspirationRecord | null | undefined): string[] {
  if (!source) return []
  try {
    // 相邻页与当前页使用同一套旧模板迁移；否则预取记录会短暂露出“动作与引导/点击填写”旧占位语。
    const data = normalizeProjectScriptTemplateData(source.data) ?? source.data
    const document = parseEditorDocument(data)
    return typeof document.image_note === 'string' ? detailNoteLines(document.image_note) : []
  } catch {
    return []
  }
}

/**
 * 相邻页与交接层的锚点视图。
 *
 * 轨道滑动时相邻页原先只渲染图片，锚点会在落位后才出现，造成闪现；这里从已预取的完整记录中
 * 以与当前画布相同的锚点坐标、字号和宽度规则生成静态锚点，并让它们随对应预览页一起移动。
 */
const detailPreviewViews = computed<Record<string, DetailPreviewView>>(() => {
  const ids = new Set<string>()
  if (detailPagerPrev.value) ids.add(detailPagerPrev.value)
  if (detailPagerNext.value) ids.add(detailPagerNext.value)
  if (detailPagerHandoff.value) ids.add(itemId.value)
  const views: Record<string, DetailPreviewView> = {}
  const scale = anchorDisplayStore.size / 100
  for (const id of ids) {
    const prepared = detailPreviews.value[id]
    if (!prepared) continue
    const size = detailPreviewFrameSize(prepared)
    let doc: EditorDocument
    try { doc = parseEditorDocument(prepared.record.data) } catch { continue }
    const anchors = doc.anchors.flatMap((anchor, index) => {
      const position = anchorToView(anchor, doc)
      if (!position.visible) return []
      const labelScale = clampAnchorLabelScale(anchor.label_scale ?? 1)
      const availableRight = (1 - position.x) * size.width - ANCHOR_LABEL_MARKER_OFFSET * scale
      const { title, description } = splitAnchorNote(anchor.note)
      return [{
        id: anchor.id,
        index,
        title,
        description,
        labelScale,
        labelMaxWidth: `${anchorLabelMaxWidth(anchorNoteLongestLine(anchor.note), availableRight, scale, labelScale)}px`,
        left: `${position.x * 100}%`,
        top: `${position.y * 100}%`,
      }]
    })
    views[id] = {
      frameStyle: { width: `${size.width}px`, height: `${size.height}px` },
      anchors,
    }
  }
  return views
})

/** 交接期间记录会短暂清空；使用目标预览记录维持说明区，避免底部文字在切换点消失再出现。 */
const detailCaptionRecord = computed<InspirationRecord | null>(() => record.value
  ?? (detailPagerHandoff.value ? detailPreviews.value[itemId.value]?.record ?? null : null))
const detailCurrentNoteLines = computed(() => {
  if (detailPagerHandoff.value) {
    const prepared = detailPreviews.value[itemId.value]
    if (prepared) return detailRecordNoteLines(prepared.record)
  }
  return detailNoteLines(noteText.value)
})
const detailCurrentTags = computed<string[]>(() => {
  if (detailPagerHandoff.value) return detailPreviews.value[itemId.value]?.record.tag_names ?? []
  return record.value?.tag_names ?? []
})
/** 相邻说明页内容缓存；当前页直接读取实时可编辑数据，避免 noteInput 模板 ref 被 v-for 变成数组。 */
const detailCaptionPreviews = computed<Record<string, DetailCaptionPreview>>(() => {
  const previews: Record<string, DetailCaptionPreview> = {}
  for (const id of [detailPagerPrev.value, detailPagerNext.value]) {
    if (!id) continue
    const preview = detailPreviews.value[id]
    previews[id] = {
      noteLines: detailRecordNoteLines(preview?.record),
      tags: preview?.record.tag_names ?? [],
    }
  }
  return previews
})
const draftAnchorView = computed(() => {
  const draft = anchorDraft.value
  if (!draft || draft.id) return null
  const position = anchorToView(draft, documentData.value)
  if (!position.visible) return null
  const width = Math.max(1, displayDimensions.value.width)
  const scale = anchorDisplayStore.size / 100
  const labelScale = clampAnchorLabelScale(draft.label_scale ?? 1)
  const availableRight = (1 - position.x) * width - ANCHOR_LABEL_MARKER_OFFSET * scale
  const { title, description } = splitAnchorNote(draft.note)
  return {
    title,
    description,
    left: `${position.x * 100}%`,
    top: `${position.y * 100}%`,
    labelScale,
    labelMaxWidth: `${anchorLabelMaxWidth(anchorNoteLongestLine(draft.note), availableRight, scale, labelScale)}px`,
  }
})
/** 水印预览与导出使用同一归一化坐标；字号随当前预览高度和用户倍率变化。 */
const watermarkOverlayStyle = computed<Record<string, string>>((): Record<string, string> => {
  const placement = watermarkDraft.value
  if (!placement) return {}
  return {
    left: `${placement.x * 100}%`,
    top: `${placement.y * 100}%`,
    fontSize: `${watermarkPreviewFontSize(displayDimensions.value.height, placement.scale)}px`,
  }
})
const cropDragStyle = computed(() => {
  const selection = cropSelection.value
  if (!selection) return {}
  return { left: `${selection.x * 100}%`, top: `${selection.y * 100}%`, width: `${selection.width * 100}%`, height: `${selection.height * 100}%` }
})
/** 详情操作栏以图片主色做极轻环境染色，浅色页面上也能看出透明磨砂层次。 */
const detailAmbientStyle = computed<Record<string, string>>(() => {
  const ambient = record.value?.dominant_color || colorAnalysis.value?.palette[0]?.hex
  const style: Record<string, string> = {}
  if (ambient) style['--detail-ambient'] = ambient
  return style
})

/** 将后端错误码映射到页面语言资源，不直接展示未经本地化的服务端文本。 */
function localError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) {
    if (cause.code === 'network') return t('common.errors.network')
    const key = `common.errors.${cause.code}`
    const translated = t(key)
    if (translated !== key) return translated
  }
  return fallback
}

/** 按当前界面语言显示颜色百分比，原始画像数值仍以数字保存在 JSONB 中。 */
function displayPercent(value: number): string {
  return `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }).format(value)}%`
}

/** 构造完整编辑数据并合并自动画像，避免编辑保存覆盖尚未写回的颜色画像。 */
function editorDataForSave(): Record<string, unknown> {
  const data: Record<string, unknown> = { ...documentData.value }
  if (colorAnalysis.value) data.color_analysis = colorAnalysis.value
  return data
}

/** 进入编辑时记录轻量 JSON 快照；撤销历史仍只管理用户编辑字段。 */
function beginEditing(): void {
  editSnapshot.value = JSON.stringify(documentData.value)
  history = new DocumentHistory(documentData.value)
  historyRevision.value += 1
  isEditing.value = true
  error.value = ''
  status.value = ''
}

/** 详情默认保持沉浸阅读；只有用户从属性面板明确选择时才进入带保存按钮的完整编辑态。 */
function startFullEditing(): void {
  // 进入完整编辑前退出属性面板URL状态、锚点输入条和水印预览，避免底部层级互相遮挡。
  closeAnchorEditor()
  syncPropertiesQuery(false)
  exitWatermarkMode()
  toolPanel.value = null
  beginEditing()
}

/** 退出编辑前确认丢弃未保存修改，并将轻量文档和撤销历史恢复至进入时快照。 */
async function cancelEditing(): Promise<void> {
  finishRgbChange()
  if (hasUnsavedChanges.value) {
    try {
      await ElMessageBox.confirm(t('editor.discardChangesText'), t('editor.discardChangesTitle'), {
        confirmButtonText: t('editor.discardChangesConfirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning',
        customClass: 'editor-glass-dialog',
      })
    } catch { return }
  }
  if (editSnapshot.value) documentData.value = JSON.parse(editSnapshot.value) as EditorDocument
  history = new DocumentHistory(documentData.value)
  historyRevision.value += 1
  editSnapshot.value = ''
  isEditing.value = false
  toolPanel.value = null
  anchorMode.value = false
  cropMode.value = false
  cropSelection.value = null
  transformDialog.value = null
  anchorEditorOpen.value = false
  anchorDraft.value = null
  error.value = ''
  status.value = ''
  scheduleRender()
}

/** 详情自动保存统一从顶部反馈，避免底栏移除后错误停留在不可见位置。 */
function showTopNotice(message: string, type: 'success' | 'error'): void {
  ElMessage({
    message,
    type,
    duration: type === 'success' ? 1600 : 2800,
    grouping: true,
    offset: 72,
    customClass: 'editor-glass-message',
  })
}

/** 统一在解析前迁移旧版策划脚本模板，保证首次打开、自动保存回包与显式保存后文案一致。 */
function parseDetailDocument(data: Record<string, unknown>): EditorDocument {
  return parseEditorDocument(normalizeProjectScriptTemplateData(data) ?? data)
}

/** 按历史条目上的 token 与当前账号/空间重新绑定滑动序列；刷新、直接打开或跨空间时自然失效。 */
function syncDetailSequence(): void {
  const token = typeof window.history.state?.galleryDetailKey === 'string' ? window.history.state.galleryDetailKey : ''
  baseDetailSequence.value = token ? galleryDetailSequence(detailScope.value, token) : null
}

/** 给滑动后的合成 click 留出抑制窗口，避免在画布上误加锚点。 */
function suppressSwipeClick(): void {
  suppressPreviewClick = true
  if (swipeClickTimer !== undefined) clearTimeout(swipeClickTimer)
  swipeClickTimer = setTimeout(() => {
    swipeClickTimer = undefined
    suppressPreviewClick = false
  }, 400)
}

/** 切换相邻图片前清空瞬态查看状态；准入条件已保证不含未保存编辑、浮层或缩放。 */
function resetDetailForSwipeSwitch(): void {
  detailImageLongPress.cancel()
  closeDetailImageMenu()
  resetZoomViewer()
  exitWatermarkMode()
  closeAnchorEditor()
  if (tagSearchTimer !== undefined) { clearTimeout(tagSearchTimer); tagSearchTimer = undefined }
  if (noteSaveTimer !== undefined) { clearTimeout(noteSaveTimer); noteSaveTimer = undefined }
  toolPanel.value = null
  tagPickerOpen.value = false
  isEditing.value = false
  cropMode.value = false
  anchorMode.value = false
  watermarkMode.value = false
  noteEditing.value = false
  movingAnchor.value = null
  resizingAnchor.value = null
  transformDialog.value = null
  anchorDraft.value = null
  const oldCanvas = sourceCanvas.value
  sourceCanvas.value = null
  releaseCanvas(oldCanvas)
  loadedImageBlob.value = null
  loadedImageKey.value = ''
  imageReady.value = false
  record.value = null
  error.value = ''
  status.value = ''
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior })
}

function beginDetailSwipe(event: TouchEvent): void {
  detailSwipeGesture = null
  if (!canSwipeDetail.value || detailPagerTurning.value || detailPagerDragging.value || event.touches.length !== 1) return
  const target = event.target
  // canvas 自身带 role=button，因此不能按 role 排除；只跳过真正可交互控件、锚点与水印手柄。
  if (target instanceof Element && target.closest('button,a,input,textarea,select,[contenteditable="true"],[role="slider"],.image-anchor,.image-anchor-resize,.image-watermark')) return
  const touch = event.touches[0]
  if (!touch) return
  detailSwipeGesture = { identifier: touch.identifier, startX: touch.clientX, startY: touch.clientY, axis: null, lastX: touch.clientX, lastTime: performance.now(), velocity: 0 }
}

/** 与策划翻页一致的减少动态效果判断：开启时跳过轨道动画，直接切换图片。 */
function detailPrefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function measureDetailViewport(): void {
  const width = detailStageViewport.value?.clientWidth ?? 0
  if (width > 0) detailPageWidth.value = width
}

/** 当前已挂载的相邻页 id（-1 上一张 / 1 下一张）；不存在时返回空字符串。 */
function detailPagerNeighbor(delta: -1 | 1): string {
  const index = detailPagerIndex.value
  return detailPagerPages.value[index + delta]?.id || ''
}

/** 首尾页继续向外拖动时使用与策划翻页一致的阻尼，跟手但不露出大块空白。 */
function detailDragOffset(dx: number): number {
  if (dx < 0 && !detailPagerNeighbor(1)) return dx * 0.28
  if (dx > 0 && !detailPagerNeighbor(-1)) return dx * 0.28
  return dx
}

/** 开始横向拖动：挂载相邻图片预览、测量舞台宽度并关闭过渡，让图片 1:1 跟手。 */
function expandDetailPager(): void {
  measureDetailViewport()
  detailPagerOffset.value = 0
  detailPagerExpanded.value = true
  detailPagerDragging.value = true
  detailPagerAnimate.value = false
  ensureDetailNeighbors()
}

/** 第二指加入捏合或页面接管手势：立即收起翻页轨道，避免缩放时舞台停在半页位置。 */
function abortDetailPagerDrag(): void {
  if (!detailPagerDragging.value) return
  if (detailTurnTimer !== undefined) { clearTimeout(detailTurnTimer); detailTurnTimer = undefined }
  detailTurnDelta = 0
  endDetailPagerTurnVisuals()
}

/** 拖动松手后的吸附：delta=0 回弹当前图，±1 滑向相邻页；320ms 后提交或收起。 */
function finishDetailTurn(delta: -1 | 0 | 1): void {
  detailPagerDragging.value = false
  detailTurnDelta = delta
  detailPagerAnimate.value = true
  detailPagerOffset.value = delta === 0 ? 0 : -delta * (Math.max(1, detailPageWidth.value) + DETAIL_PAGE_GAP)
  detailPagerTurning.value = true
  if (detailPrefersReducedMotion()) { completeDetailTurn(); return }
  if (detailTurnTimer !== undefined) clearTimeout(detailTurnTimer)
  detailTurnTimer = setTimeout(completeDetailTurn, DETAIL_PAGE_TRANSITION_MS)
}

/** 收起轨道并恢复动画；等待两帧无过渡采样，避免收起时基准位置变化被当成位移动画重播。 */
function endDetailPagerTurnVisuals(): void {
  detailPagerHandoff.value = false
  detailPagerTurning.value = false
  detailPagerDragging.value = false
  detailPagerExpanded.value = false
  detailPagerAnimate.value = false
  detailPagerOffset.value = 0
  detailTurnDelta = 0
  detailHandoffToken += 1
  if (detailHandoffFrame) { cancelAnimationFrame(detailHandoffFrame); detailHandoffFrame = 0 }
  void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    // 两帧内若已开始下一次拖动/翻页或交接，保持无过渡，避免新跟手被旧定时帧打开动画。
    if (!detailPagerDragging.value && !detailPagerTurning.value && !detailPagerHandoff.value) detailPagerAnimate.value = true
  })))
  ensureDetailNeighbors()
}

/** 过渡结束：有目标页则更新序列并切换路由；否则回弹当前图。 */
function completeDetailTurn(): void {
  if (detailTurnTimer !== undefined) { clearTimeout(detailTurnTimer); detailTurnTimer = undefined }
  const delta = detailTurnDelta
  detailTurnDelta = 0
  if (delta === 0) { endDetailPagerTurnVisuals(); return }
  const nextId = adjacentGalleryDetailID(activeDetailSequence.value?.ids ?? [], itemId.value, delta)
  if (!nextId) { endDetailPagerTurnVisuals(); return }
  suppressSwipeClick()
  void commitDetailPage(nextId)
}

/** 更新序列指针并用 replace 切换到目标图；历史条目与图库来源 token 保持不变。 */
async function commitDetailPage(nextId: string): Promise<void> {
  const sequence = activeDetailSequence.value
  if (!sequence || !sequence.ids.includes(nextId) || !setGalleryDetailCurrent(detailScope.value, sequence.token, nextId)) {
    endDetailPagerTurnVisuals()
    return
  }
  try {
    await router.replace({
      name: 'edit-inspiration', params: { id: nextId }, query: route.query,
      state: { ...(window.history.state || {}), galleryDetailKey: sequence.token },
    })
  } catch {
    endDetailPagerTurnVisuals()
  }
}

/** 键盘左右键与滑动共用：先挂载相邻页再滑向目标；末尾分页或减少动态效果时退回即时切换。 */
function turnDetailPage(delta: -1 | 1): void {
  if (!canSwipeDetail.value || detailPagerTurning.value || detailPagerDragging.value) return
  const nextId = adjacentGalleryDetailID(activeDetailSequence.value?.ids ?? [], itemId.value, delta)
  if (!nextId || detailPrefersReducedMotion()) { void navigateDetail(delta); return }
  measureDetailViewport()
  detailPagerExpanded.value = true
  detailPagerDragging.value = false
  detailPagerAnimate.value = false
  detailPagerOffset.value = 0
  detailTurnDelta = delta
  detailPagerTurning.value = true
  ensureDetailNeighbors()
  void nextTick(() => {
    void detailStageViewport.value?.querySelector<HTMLElement>('.detail-stage-track')?.offsetWidth
    detailPagerAnimate.value = true
    detailPagerOffset.value = -delta * (Math.max(1, detailPageWidth.value) + DETAIL_PAGE_GAP)
    if (detailTurnTimer !== undefined) clearTimeout(detailTurnTimer)
    detailTurnTimer = setTimeout(completeDetailTurn, DETAIL_PAGE_TRANSITION_MS)
  })
}

/** 相邻图预取：只保留上一张/下一张与交接目标的预览引用；失败时滑入页显示深色占位，不阻塞翻页。 */
function ensureDetailNeighbors(): void {
  const sequence = activeDetailSequence.value
  if (!sequence || managementMode.value || route.query.returnTo) return
  const prev = adjacentGalleryDetailID(sequence.ids, itemId.value, -1)
  const next = adjacentGalleryDetailID(sequence.ids, itemId.value, 1)
  const keep = new Set<string>([prev, next].filter(Boolean) as string[])
  if (detailPagerHandoff.value) keep.add(itemId.value)
  const retained: Record<string, PreparedInspirationDetail> = {}
  for (const id of keep) if (detailPreviews.value[id]) retained[id] = detailPreviews.value[id]
  if (Object.keys(retained).length !== Object.keys(detailPreviews.value).length) detailPreviews.value = retained
  for (const id of [prev, next]) {
    if (!id || detailPreviews.value[id]) continue
    const record = sequence.records.find(item => item.business_id === id)
    if (!record) continue
    void preloadInspirationDetail(record).then(prepared => {
      const current = activeDetailSequence.value
      if (!current || !current.ids.includes(id)) return
      const stillNeeded = id === adjacentGalleryDetailID(current.ids, itemId.value, -1)
        || id === adjacentGalleryDetailID(current.ids, itemId.value, 1)
        || (detailPagerHandoff.value && id === itemId.value)
      if (!stillNeeded) return
      detailPreviews.value = { ...detailPreviews.value, [id]: prepared }
    }).catch(() => { /* 预览失败保留深色占位；提交后由 loadExisting 决定是否显示错误 */ })
  }
  if (!next && sequence.ids.length < sequence.total && !detailPagePrefetching) void ensureNextDetailPage()
}

/** 当前是已加载序列的最后一张且图库还有下一页时，后台预取下一页，让继续左滑也能展示真实下一页。 */
async function ensureNextDetailPage(): Promise<void> {
  const sequence = activeDetailSequence.value
  if (!sequence || detailPagePrefetching || sequence.ids.length >= sequence.total || adjacentGalleryDetailID(sequence.ids, itemId.value, 1)) return
  detailPagePrefetching = true
  try {
    const result = await api.inspirations(sequence.page + 1, sequence.pageSize, sequence.request)
    const updated = appendGalleryDetailPage(detailScope.value, sequence.token, result.items, result.page, result.total)
    if (updated && baseDetailSequence.value?.token === sequence.token) {
      baseDetailSequence.value = updated
      ensureDetailNeighbors()
    }
  } catch { /* 预取失败时继续使用 navigateDetail 的即时分页与错误提示兜底 */ }
  finally { detailPagePrefetching = false }
}

/** 新画布绘制完成（或加载失败）后结束交接，收起预览覆盖层与轨道。 */
function completeDetailHandoff(): void {
  if (!detailPagerHandoff.value) return
  detailPagerHandoff.value = false
  detailPagerTurning.value = false
  detailPagerDragging.value = false
  detailPagerExpanded.value = false
  detailPagerAnimate.value = false
  detailPagerOffset.value = 0
  detailTurnDelta = 0
  detailHandoffToken += 1
  if (detailHandoffFrame) { cancelAnimationFrame(detailHandoffFrame); detailHandoffFrame = 0 }
  void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!detailPagerDragging.value && !detailPagerTurning.value && !detailPagerHandoff.value) detailPagerAnimate.value = true
  })))
  scheduleDetailNeighbors()
}

/**
 * 相邻页预取包含 1600px 解码、PNG 编码和图片解码，属于后台工作。
 * 等共享进入动画结束并留出交接淡出时间后再启动，避免拖慢当前图片进入详情的最后一帧。
 */
function scheduleDetailNeighbors(delay = 90): void {
  const version = decodeVersion
  const token = ++detailNeighborVersion
  clearDetailNeighborSchedule()
  void waitForSharedOpenSettle().then(() => {
    if (token !== detailNeighborVersion || version !== decodeVersion) return
    detailNeighborTimer = window.setTimeout(() => {
      detailNeighborTimer = undefined
      if (token !== detailNeighborVersion || version !== decodeVersion) return
      const run = () => {
        detailNeighborIdle = undefined
        if (token !== detailNeighborVersion || version !== decodeVersion) return
        ensureDetailNeighbors()
      }
      // 相邻预览包含 PNG 编码；优先放到浏览器空闲时段，用户正在滑动或点击时会自动让路。
      if (typeof window.requestIdleCallback === 'function') {
        detailNeighborIdle = window.requestIdleCallback(run, { timeout: 1500 })
      } else {
        detailNeighborTimer = window.setTimeout(() => { detailNeighborTimer = undefined; run() }, 160)
      }
    }, delay)
  })
}

/** 取消尚未执行的相邻页预取调度；编辑、翻页或卸载时旧代次不再占用主线程。 */
function clearDetailNeighborSchedule(): void {
  if (detailNeighborTimer !== undefined) {
    window.clearTimeout(detailNeighborTimer)
    detailNeighborTimer = undefined
  }
  if (detailNeighborIdle !== undefined && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(detailNeighborIdle)
    detailNeighborIdle = undefined
  }
}

/** 单指先锁方向：纵向滚动交给浏览器，横向锁定后挂载相邻页、1:1 跟手并抑制合成 click。 */
function moveDetailSwipe(event: TouchEvent): void {
  const gesture = detailSwipeGesture
  if (!gesture) return
  if (event.touches.length !== 1) {
    detailSwipeGesture = null
    abortDetailPagerDrag()
    return
  }
  const touch = Array.from(event.touches).find(item => item.identifier === gesture.identifier)
  if (!touch) return
  const dx = touch.clientX - gesture.startX
  const dy = touch.clientY - gesture.startY
  if (gesture.axis === null) {
    if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
      gesture.axis = 'y'
      detailImageLongPress.cancel()
      return
    }
    if (Math.abs(dx) >= DETAIL_SWIPE_MIN_START && Math.abs(dx) > Math.abs(dy) * SWIPE_AXIS_RATIO) {
      gesture.axis = 'x'
      detailImageLongPress.cancel()
      suppressSwipeClick()
      expandDetailPager()
    } else return
  }
  if (gesture.axis !== 'x') return
  if (event.cancelable) event.preventDefault()
  const now = performance.now()
  const elapsed = Math.max(1, now - gesture.lastTime)
  gesture.velocity = (touch.clientX - gesture.lastX) / elapsed
  gesture.lastX = touch.clientX
  gesture.lastTime = now
  detailPagerOffset.value = detailDragOffset(dx)
  if (Math.abs(dx) > DETAIL_SWIPE_MIN_START) suppressSwipeClick()
}

/** 松手后按共享灵敏度（8% 页宽或 0.18px/ms 轻扫）吸附翻页；首尾/未挂载目标时回弹或退回即时切换。 */
function endDetailSwipe(event: TouchEvent): void {
  const gesture = detailSwipeGesture
  detailSwipeGesture = null
  if (!gesture || gesture.axis !== 'x' || !detailPagerDragging.value) return
  const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.identifier) ?? event.changedTouches[0]
  if (!touch) { finishDetailTurn(0); return }
  const dx = touch.clientX - gesture.startX
  const dy = touch.clientY - gesture.startY
  const heldStill = performance.now() - gesture.lastTime > SWIPE_HELD_STILL_MS
  const velocity = heldStill ? 0 : gesture.velocity
  let delta = pagerSwipeDirection(dx, detailPageWidth.value, velocity)
  if (delta !== 0 && !detailPagerNeighbor(delta)) {
    const sequence = activeDetailSequence.value
    // 只有末尾分页尚未预取完成（已加载序列 < 总数）才退回即时导航兜底；首张右滑等真实边界应与策划翻页一致回弹。
    if (delta === 1 && sequence && sequence.ids.length < sequence.total) {
      endDetailPagerTurnVisuals()
      void navigateDetail(delta)
      return
    }
    delta = 0
  }
  suppressSwipeClick()
  finishDetailTurn(delta)
}

function cancelDetailSwipe(): void {
  detailSwipeGesture = null
  if (detailPagerDragging.value) finishDetailTurn(0)
}

/** 跳到序列中的相邻图片；末尾且图库仍有下一页时按已应用请求继续分页，首尾不循环。 */
async function navigateDetail(delta: -1 | 1): Promise<void> {
  const sequence = activeDetailSequence.value
  if (!sequence || !canSwipeDetail.value) return
  if (!sequence.ids.includes(itemId.value)) return
  let nextId = adjacentGalleryDetailID(sequence.ids, itemId.value, delta)
  if (!nextId && delta > 0 && sequence.ids.length < sequence.total) {
    detailSwipeLoading.value = true
    try {
      const result = await api.inspirations(sequence.page + 1, sequence.pageSize, sequence.request)
      const updated = appendGalleryDetailPage(detailScope.value, sequence.token, result.items, result.page, result.total)
      if (updated && baseDetailSequence.value?.token === sequence.token) baseDetailSequence.value = updated
      nextId = adjacentGalleryDetailID(sequence.ids, itemId.value, delta)
    } catch (cause) {
      showTopNotice(localError(cause, t('editor.loadError')), 'error')
    } finally { detailSwipeLoading.value = false }
  }
  if (!nextId || !sequence.ids.includes(nextId) || !canSwipeDetail.value) return
  suppressSwipeClick()
  if (!setGalleryDetailCurrent(detailScope.value, sequence.token, nextId)) return
  await router.replace({
    name: 'edit-inspiration', params: { id: nextId }, query: route.query,
    state: { ...(window.history.state || {}), galleryDetailKey: sequence.token },
  })
}

/** 桌面键盘左右箭头作为滑动手势的等价入口；输入框、锚点滑块与编辑态不拦截。 */
function onDetailKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (!canSwipeDetail.value) return
  const target = event.target
  if (target instanceof Element && target.closest('input,textarea,select,[contenteditable="true"],[role="slider"],.image-anchor')) return
  event.preventDefault()
  turnDetailPage(event.key === 'ArrowRight' ? 1 : -1)
}

/** 文档自动保存按提交顺序串行执行，防止备注、锚点和颜色画像互相覆盖。 */
function queueDetailWrite(nextData: Record<string, unknown>): Promise<InspirationRecord> {
  const expectedId = itemId.value
  const payload = JSON.parse(JSON.stringify(nextData)) as Record<string, unknown>
  const operation = detailWriteChain.then(async () => {
    const updated = await api.updateInspiration(expectedId, payload)
    if (record.value?.business_id === updated.business_id) record.value = updated
    return updated
  })
  detailWriteChain = operation.then(() => undefined, () => undefined)
  return operation
}

/** 只有本地文档没有继续变化时才采用服务端响应，避免迟到保存覆盖正在输入的新内容。 */
function mergePersistedDocument(updated: InspirationRecord, expectedRevision: number): void {
  if (detailLocalRevision !== expectedRevision || record.value?.business_id !== updated.business_id) return
  documentData.value = parseDetailDocument(updated.data)
  history = new DocumentHistory(documentData.value)
  historyRevision.value += 1
  scheduleRender()
}

/** 输入暂停后自动提交整图备注；始终以最新草稿为准，保存期间的新输入会继续排队。 */
async function flushImageNote(showSuccess = true): Promise<boolean> {
  if (noteSaveTimer !== undefined) {
    window.clearTimeout(noteSaveTimer)
    noteSaveTimer = undefined
  }
  if (noteSavePromise) return noteSavePromise

  noteSavePromise = (async () => {
    let saved = false
    while (noteDraft.value !== notePersisted.value) {
      const expectedRevision = detailLocalRevision
      const note = noteDraft.value
      noteSaving.value = true
      try {
        const updated = await queueDetailWrite({ ...editorDataForSave(), image_note: note })
        notePersisted.value = note
        saved = true
        mergePersistedDocument(updated, expectedRevision)
      } catch (cause) {
        showTopNotice(localError(cause, t('editor.noteSaveFailed')), 'error')
        return false
      } finally {
        noteSaving.value = false
      }
    }
    if (saved && showSuccess) showTopNotice(t('editor.noteAutosaved'), 'success')
    return true
  })()

  try { return await noteSavePromise }
  finally { noteSavePromise = null }
}

/** 备注停止输入约半秒后自动落库；失焦和离页会通过 flushImageNote 立即补交。 */
function scheduleImageNoteSave(): void {
  if (noteSaveTimer !== undefined) window.clearTimeout(noteSaveTimer)
  noteSaveTimer = window.setTimeout(() => {
    noteSaveTimer = undefined
    void flushImageNote()
  }, 650)
}

/** 点击详情说明空白区进入原地编辑，不打开底栏或额外编辑页。 */
async function startImageNoteEditing(): Promise<void> {
  if (isEditing.value) return
  noteEditing.value = true
  await nextTick()
  noteInput.value?.focus()
}

/** 备注输入先更新本地文档，自动保存期间仍可从顶部通知看到最终成功或失败。 */
function handleImageNoteInput(value: string | number): void {
  const text = String(value).slice(0, 500)
  noteDraft.value = text
  documentData.value = { ...documentData.value, image_note: text }
  detailLocalRevision += 1
  scheduleImageNoteSave()
}

/** 自动画像只合并到已保存数据；独立写入进行时，编辑保存会等待它完成再提交完整文档。 */
async function persistColorAnalysis(profile: ColorAnalysis, baseData: Record<string, unknown>): Promise<void> {
  if (!isExisting.value || !record.value) return
  if (colorWritePromise) { await colorWritePromise; return }

  colorAnalysisSaving.value = true
  colorAnalysisError.value = ''
  const pending = (async () => {
    try {
      await queueDetailWrite({ ...baseData, color_analysis: profile })
      colorAnalysisError.value = ''
    } catch (cause) {
      colorAnalysisError.value = localError(cause, t('editor.colorAnalysisSaveFailed'))
    } finally {
      colorAnalysisSaving.value = false
    }
  })()
  colorWritePromise = pending
  try { await pending }
  finally { if (colorWritePromise === pending) colorWritePromise = null }
}

/** 重新读取缺失画像或重试保存失败的画像；错误只影响画像，不阻断图片详情。 */
async function retryColorAnalysis(): Promise<void> {
  if (!sourceCanvas.value || !record.value || saving.value || colorAnalysisSaving.value) return
  colorAnalysisError.value = ''
  let profile = colorAnalysis.value
  if (!profile) {
    try {
      profile = analyzeImageColors(sourceCanvas.value)
      colorAnalysis.value = profile
    } catch {
      colorAnalysisError.value = t('editor.colorAnalysisFailed')
      return
    }
  }
  await persistColorAnalysis(profile, record.value.data)
}

/** 每次提交建立一条轻量文档历史，不复制 canvas 像素或原图文件。 */
function commit(next: EditorDocument): void {
  history ??= new DocumentHistory(documentData.value)
  documentData.value = history.commit(next)
  if (isExisting.value && !isEditing.value) detailLocalRevision += 1
  historyRevision.value += 1
  scheduleRender()
}

function undo(): void {
  finishRgbChange()
  if (!history?.canUndo) return
  documentData.value = history.undo()
  historyRevision.value += 1
  scheduleRender()
}

function redo(): void {
  finishRgbChange()
  if (!history?.canRedo) return
  documentData.value = history.redo()
  historyRevision.value += 1
  scheduleRender()
}

/** 颜色滑杆的连续输入只在拖动结束时写入一次历史，预览仍随输入更新。 */
function updateRgb(channel: RGBChannel, value: string): void {
  rgbBefore ??= JSON.stringify(documentData.value)
  documentData.value = { ...documentData.value, rgb: { ...documentData.value.rgb, [channel]: Number(value) } }
  scheduleRender()
}

function finishRgbChange(): void {
  if (rgbBefore === null) return
  const before = rgbBefore
  rgbBefore = null
  if (before !== JSON.stringify(documentData.value)) commit(documentData.value)
}

/** 编辑新图时只解码成有限尺寸预览；浏览器原始 File 保持独立不变。 */
async function selectFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await loadSelectedFile(file)
}

async function selectUploadedFile(file: UploadFile): Promise<void> {
  if (file.raw) await loadSelectedFile(file.raw)
}

async function loadSelectedFile(file: File): Promise<void> {
  const version = ++decodeVersion
  error.value = ''
  status.value = ''
  colorAnalysis.value = null
  colorAnalysisError.value = ''
  imageMetadata.value = null
  imageReady.value = false
  resizeObserver?.disconnect()
  resizeObserver = null
  fitBox.value = { width: 0, height: 0 }
  imageFile.value = file
  filename.value = file.name
  uploadSourceKey = ''
  uploadWorkKey = ''
  loadedImageBlob.value = null
  loadedImageKey.value = ''
  releaseCanvas(sourceCanvas.value)
  sourceCanvas.value = null
  documentData.value = createEditorDocument()
  history = new DocumentHistory(documentData.value)
  historyRevision.value += 1
  loading.value = true
  try {
    imageMetadata.value = await readInspirationImageMetadata(file)
    if (version !== decodeVersion) return
    const decoded = await decodeImagePreview(file)
    if (version !== decodeVersion) { releaseCanvas(decoded.canvas); return }
    sourceCanvas.value = decoded.canvas
    downsampled.value = decoded.wasDownsampled
    imageReady.value = true
    scheduleRender()
    await nextTick()
    observeStage()
  } catch {
    if (version === decodeVersion) error.value = t('editor.decodeFailed')
  } finally { if (version === decodeVersion) loading.value = false }
}

/** 打开既有记录时读取压缩后的工作图，避免依赖后台会回收的原图 key。 */
async function loadExisting(): Promise<void> {
  const version = ++decodeVersion
  loading.value = true
  error.value = ''
  colorAnalysis.value = null
  colorAnalysisError.value = ''
  try {
    // 图库点击已交接的记录直接复用；否则加入列表预取正在进行的元数据请求，避免重复接口。
    const handed = !managementMode.value ? takeDetailRecord(itemId.value) : null
    const pendingRecord = !managementMode.value ? peekInspirationRecord(itemId.value) : undefined
    const loaded = handed ?? await (pendingRecord ?? api.inspiration(itemId.value))
    if (version !== decodeVersion) return
    const previewSeed = !managementMode.value ? takeDetailPreview(itemId.value, loaded.updated_at || '') : null
    // 旧版策划脚本自动模板在读取时迁移展示，避免历史图片继续显示“动作与引导/点击填写”旧文案。
    loaded.data = normalizeProjectScriptTemplateData(loaded.data) ?? loaded.data
    record.value = loaded
    tagNames.value = [...(loaded.tag_names ?? [])]
    tagOptions.value = [...tagNames.value]
    searchTagOptions('')
    imageMetadata.value = loaded.image_metadata ?? null
    filename.value = loaded.file_name || t('gallery.untitled')
    documentData.value = parseDetailDocument(loaded.data)
    noteDraft.value = typeof documentData.value.image_note === 'string' ? documentData.value.image_note : ''
    notePersisted.value = noteDraft.value
    detailLocalRevision = 0
    history = new DocumentHistory(documentData.value)
    // 列表低清预览只在文档没有旋转、裁切或 RGB 偏移时与最终画布等价；已渲染的详情预取不受此限制。
    const rawPreviewCompatible = documentData.value.rotation === 0
      && documentData.value.crop.x === 0 && documentData.value.crop.y === 0
      && documentData.value.crop.width === 1 && documentData.value.crop.height === 1
      && documentData.value.rgb.red === 0 && documentData.value.rgb.green === 0 && documentData.value.rgb.blue === 0
    const provisional: PreparedInspirationDetail | null = previewSeed
      && previewSeed.image.complete && previewSeed.image.naturalWidth > 0 && (previewSeed.rendered || rawPreviewCompatible)
      ? { record: loaded, image: previewSeed.image, url: previewSeed.url }
      : null
    if (provisional) {
      // 先用来源列表的已解码预览撑起最终画布布局，再让共享开合快照对齐到该帧，避免动画结束后再次缩放跳位。
      detailPreviews.value = { ...detailPreviews.value, [itemId.value]: provisional }
      detailPagerHandoff.value = true
      await nextTick()
      if (version !== decodeVersion) return
      observeStage()
      measureDetailViewport()
      await nextTick()
      if (version !== decodeVersion) return
      const previewFrame = detailStageViewport.value?.querySelector<HTMLElement>('.detail-stage-preview.is-handoff .detail-preview-frame')
      if (previewFrame) detailImageReady(previewFrame)
      // 预览已接管最终布局，工作图下载、解码和画布渲染让到共享开合之后，避免与入场动画争用主线程。
      await waitForSharedOpenSettle()
      if (version !== decodeVersion) return
      // 再等共享快照真正淡出、预览层独立呈现后开始重解码，避免解码阻塞交接的最后一帧。
      await waitForMotionImagesRemoved()
      if (version !== decodeVersion) return
    }
    const workImage = await api.download(loaded.image_key)
    if (version !== decodeVersion) return
    loadedImageBlob.value = workImage
    loadedImageKey.value = loaded.image_key
    const decoded = await decodeImagePreview(workImage)
    if (version !== decodeVersion) { releaseCanvas(decoded.canvas); return }
    sourceCanvas.value = decoded.canvas
    downsampled.value = decoded.wasDownsampled
    const storedProfile = isColorAnalysis(loaded.data.color_analysis) ? loaded.data.color_analysis : null
    colorAnalysis.value = storedProfile
    if (!storedProfile) {
      try {
        const profile = analyzeImageColors(decoded.canvas)
        colorAnalysis.value = profile
        void persistColorAnalysis(profile, loaded.data)
      } catch {
        colorAnalysisError.value = t('editor.colorAnalysisFailed')
      }
    }
    imageReady.value = true
    scheduleRender()
    await nextTick()
    observeStage()
    // 相邻预览要解码 1600px 并编码 PNG，放到本次共享进入动画和交接淡出之后再由空闲阶段启动。
    scheduleDetailNeighbors()
  } catch (cause) {
    if (version === decodeVersion) {
      error.value = localError(cause, t('editor.loadError'))
      // 记录无法打开时不要在错误页上保留属性浮层，同时移除可直接分享的过期 URL 状态。
      toolPanel.value = null
      syncPropertiesQuery(false)
    }
  }
  finally { if (version === decodeVersion) loading.value = false }
}

/** 通过带用户范围的分页接口远程检索标签名称，保留当前已选项供多选框稳定显示。 */
function searchTagOptions(query: string): void {
  if (managementMode.value) { tagOptions.value = [...tagNames.value]; return }
  if (tagSearchTimer !== undefined) window.clearTimeout(tagSearchTimer)
  const version = ++tagSearchVersion
  tagSearchError.value = ''
  tagSearchTimer = window.setTimeout(async () => {
    tagOptionsLoading.value = true
    try {
      const result = await api.tags(1, 100, query)
      if (version !== tagSearchVersion) return
      tagOptions.value = [...new Set([...tagNames.value, ...result.items.map(tag => tag.content)])]
    } catch (cause) {
      if (version === tagSearchVersion) {
        tagSearchError.value = localError(cause, t('editor.tagSearchFailed'))
      }
    } finally {
      if (version === tagSearchVersion) {
        tagOptionsLoading.value = false
        tagSearchTimer = undefined
      }
    }
  }, 160)
}

/** 标签变更立即提交完整名称集合；失败时恢复服务端确认过的选择，避免误显示未保存内容。 */
async function saveTagNames(names: string[]): Promise<boolean> {
  const current = record.value
  if (!current || tagSaving.value) return false
  const nextNames = [...new Set(names.map(name => name.trim()).filter(Boolean))]
  const previousNames = [...(current.tag_names ?? [])]
  if (nextNames.length === previousNames.length && nextNames.every((name, index) => name === previousNames[index])) {
    tagNames.value = previousNames
    return true
  }

  tagNames.value = nextNames
  tagOptions.value = [...new Set([...nextNames, ...tagOptions.value])]
  tagSaveError.value = ''
  tagSaveStatus.value = ''
  tagSaving.value = true
  let saved = false
  const pending = (async () => {
    try {
      const updated = await api.updateInspirationTags(current.business_id, nextNames)
      if (record.value?.business_id === current.business_id) {
        const savedNames = updated.tag_names ?? nextNames
        record.value = { ...record.value, tag_ids: updated.tag_ids, tag_names: savedNames, updated_at: updated.updated_at }
        tagNames.value = [...savedNames]
        tagOptions.value = [...new Set([...savedNames, ...tagOptions.value])]
        tagSaveStatus.value = t('editor.tagSaved')
      }
      saved = true
    } catch (cause) {
      if (record.value?.business_id === current.business_id) tagNames.value = [...(record.value.tag_names ?? previousNames)]
      tagSaveError.value = localError(cause, t('editor.tagSaveFailed'))
    } finally {
      tagSaving.value = false
    }
  })()
  tagWritePromise = pending
  void pending.finally(() => {
    if (tagWritePromise === pending) tagWritePromise = null
  })
  await pending
  return saved
}

/** 长按或键盘删除单个标签，成功后用短提示确认，失败沿用现有标签错误反馈。 */
async function removeDetailTag(name: string): Promise<void> {
  pressedDetailTag.value = ''
  detailTagLongPress.cancel()
  if (tagSaving.value) return
  const saved = await saveTagNames((record.value?.tag_names ?? []).filter(tag => tag !== name))
  if (saved) ElMessage({ message: t('editor.tagRemoved', { name }), type: 'success', duration: 1600, grouping: true, customClass: 'editor-glass-message' })
  else if (tagSaveError.value) ElMessage({ message: tagSaveError.value, type: 'error', duration: 2400, grouping: true, customClass: 'editor-glass-message' })
}

/** 标签设置独立于底部操作栏，通过行尾“更多”打开透明磨砂选择框。 */
function toggleTagPicker(): void {
  syncPropertiesQuery(false)
  toolPanel.value = null
  tagPickerOpen.value = !tagPickerOpen.value
}

function closeTagPicker(): void {
  tagPickerOpen.value = false
  detailTagQuery.value = ''
}

/** 点击选项切换标签；选择结果立即写入服务端并同步当前详情。 */
async function toggleDetailTag(name: string): Promise<void> {
  if (tagSaving.value) return
  const selected = tagNames.value.includes(name)
  await saveTagNames(selected ? tagNames.value.filter(tag => tag !== name) : [...tagNames.value, name])
}

/** 输入新名称后回车或点击新增，空值和重复值不会产生额外请求。 */
async function addTypedDetailTag(): Promise<void> {
  const name = detailTagQuery.value.trim()
  if (!name || tagSaving.value || tagNames.value.includes(name)) return
  const saved = await saveTagNames([...tagNames.value, name])
  if (saved) {
    detailTagQuery.value = ''
    searchTagOptions('')
  }
}

function handleTagQueryInput(value: string | number): void {
  detailTagQuery.value = String(value)
  searchTagOptions(detailTagQuery.value)
}

/** 长按期间显示按压进度；移动超过容差即转为滚动并取消删除。 */
function beginDetailTagPress(event: PointerEvent, name: string): void {
  if (tagSaving.value) return
  pressedDetailTag.value = name
  detailTagLongPress.start(event.clientX, event.clientY)
}

function moveDetailTagPress(event: PointerEvent): void {
  detailTagLongPress.move(event.clientX, event.clientY)
}

function endDetailTagPress(): void {
  detailTagLongPress.cancel()
  pressedDetailTag.value = ''
}

const detailTagOptions = computed(() => [...new Set([...tagNames.value, ...tagOptions.value])])

watch(tagPickerOpen, async open => {
  if (!open) return
  tagSaveError.value = ''
  searchTagOptions(detailTagQuery.value)
  await nextTick()
  document.querySelector<HTMLInputElement>('.detail-tag-picker input')?.focus()
})

watch(isEditing, editing => { if (editing) tagPickerOpen.value = false })
watch(anchorEditorOpen, async open => {
  if (!open) {
    stopAnchorEditorViewportTracking()
    restoreAnchorEditorScroll()
    return
  }
  captureAnchorEditorScroll()
  startAnchorEditorViewportTracking()
  await nextTick()
  const textarea = document.querySelector<HTMLTextAreaElement>('.anchor-inline-editor textarea')
  if (textarea) textarea.focus({ preventScroll: true })
  else anchorEditorInput.value?.focus()
  restoreAnchorEditorScroll()
})

/** 画布更新合并到下一帧，避免 RGB 拖动时重复做高分辨率像素循环。 */
function scheduleRender(): void {
  if (frameRequest) cancelAnimationFrame(frameRequest)
  frameRequest = requestAnimationFrame(() => {
    frameRequest = 0
    const source = sourceCanvas.value
    const target = previewCanvas.value
    if (!source || !target || !imageReady.value) return
    try {
      const output = renderDocumentPreview(source, documentData.value)
      target.width = output.width
      target.height = output.height
      const context = target.getContext('2d')
      if (context) context.drawImage(output, 0, 0)
      // 背景按详情框比例裁切铺满，只保留低分辨率预览，避免再复制一份原图像素。
      const backdrop = backdropCanvas.value
      if (backdrop) {
        const stageWidth = Math.max(1, fitBox.value.width || target.width)
        const stageHeight = Math.max(1, fitBox.value.height || target.height)
        // 相邻预览用 object-fit: cover 铺满 stage+88px 的背景框；画布按同一外扩框比例裁切，切换前后颜色与裁取区域一致。
        const backdropWidth = stageWidth + DETAIL_BACKDROP_INSET * 2
        const backdropHeight = stageHeight + DETAIL_BACKDROP_INSET * 2
        const backdropRatio = backdropWidth / backdropHeight
        const targetRatio = target.width / target.height
        let sourceX = 0
        let sourceY = 0
        let sourceWidth = target.width
        let sourceHeight = target.height
        if (targetRatio > backdropRatio) {
          sourceWidth = target.height * backdropRatio
          sourceX = (target.width - sourceWidth) / 2
        } else {
          sourceHeight = target.width / backdropRatio
          sourceY = (target.height - sourceHeight) / 2
        }
        backdrop.width = Math.max(1, Math.min(480, Math.round(backdropWidth)))
        backdrop.height = Math.max(1, Math.round(backdrop.width / backdropRatio))
        backdrop.getContext('2d')?.drawImage(
          target,
          sourceX,
          sourceY,
          sourceWidth,
          sourceHeight,
          0,
          0,
          backdrop.width,
          backdrop.height,
        )
      }
      releaseCanvas(output)
      detailImageReady(target)
    } catch { error.value = t('editor.decodeFailed') }
  })
}

// 进入或退出详情态会挂载/移除低清背景画布；下一帧同步当前编辑结果。
watch(isEditing, () => { void nextTick(() => scheduleRender()) })

/** 按用户当前拖动框反算原图坐标；坐标语义不随旋转角度改变。 */
function stagePoint(event: PointerEvent): { x: number; y: number } {
  const bounds = previewCanvas.value?.getBoundingClientRect()
  if (!bounds) return { x: 0, y: 0 }
  return { x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) }
}

function openDetailImageMenu(): void {
  if (!isExisting.value || isEditing.value || cropMode.value || watermarkMode.value || anchorEditorOpen.value || deletingDetailImage.value) return
  // 桌面右键会先由全局菜单捕获；打开原生底部操作层前关闭它，避免两层同时出现。
  closeMenu()
  detailImageMenuOpen.value = true
}

function closeDetailImageMenu(): void {
  detailImageMenuOpen.value = false
}

/** 保存按钮复用属性面板导出，确保与“下载图片”使用同一质量和平台保存路径。 */
async function saveDetailImage(): Promise<void> {
  closeDetailImageMenu()
  await exportEditedImage(false)
}

/** 删除当前图片；策划引用冲突时保留当前页面并展示错误。 */
async function deleteDetailImage(): Promise<void> {
  const imageID = record.value?.business_id
  if (!imageID || deletingDetailImage.value) return
  closeDetailImageMenu()
  try {
    await ElMessageBox.confirm(t('organizations.deleteImageConfirm'), t('contextMenu.deleteImage'), {
      confirmButtonText: t('contextMenu.deleteImage'),
      cancelButtonText: t('common.cancel'),
      type: 'warning',
      customClass: 'editor-glass-dialog',
    })
  } catch { return }
  deletingDetailImage.value = true
  try {
    // 删除前先结束已经提交的自动保存；尚未提交的草稿随图片一起删除，避免离页守卫再次写入。
    if (noteSaveTimer !== undefined) {
      window.clearTimeout(noteSaveTimer)
      noteSaveTimer = undefined
    }
    if (noteSavePromise) await noteSavePromise
    if (tagWritePromise) await tagWritePromise
    if (colorWritePromise) await colorWritePromise
    await detailWriteChain
    await api.deleteInspiration(imageID)
    detailImageDeleted = true
    ElMessage.success(t('contextMenu.imageDeleted'))
    if (managementMode.value) router.back()
    // 从策划选择器进入浏览时，删除未被引用的图片后回到原策划，而不是跳去灵感库。
    else if (detailBackTarget.value !== '/inspirations') {
      if (window.history.state?.back === detailBackTarget.value) router.back()
      else await router.replace(detailBackTarget.value)
    }
    else await router.replace('/inspirations')
  } catch (cause) {
    showTopNotice(localError(cause, t('contextMenu.imageDeleteFailed')), 'error')
  } finally { deletingDetailImage.value = false }
}

watch(detailImageMenuOpen, async open => {
  if (!open) return
  await nextTick()
  detailImageMenuSheet.value?.focus({ preventScroll: true })
})

/** 仅在裁切模式记录起点，并捕获当前指针以支持拖出画布边缘。 */
function beginCropSelection(event: PointerEvent): void {
  if (!cropMode.value || !previewCanvas.value) return
  selectionStart = stagePoint(event)
  cropSelection.value = { x: selectionStart.x, y: selectionStart.y, width: 0, height: 0 }
  previewCanvas.value.setPointerCapture(event.pointerId)
}

/** 随指针移动更新归一化裁切框，不复制或重采样原图像素。 */
function moveCropSelection(event: PointerEvent): void {
  if (!cropMode.value || !selectionStart) return
  const point = stagePoint(event)
  cropSelection.value = { x: Math.min(selectionStart.x, point.x), y: Math.min(selectionStart.y, point.y), width: Math.abs(point.x - selectionStart.x), height: Math.abs(point.y - selectionStart.y) }
}

/** 指针抬起时固定最终裁切框，供用户确认或取消。 */
function endCropSelection(event: PointerEvent): void {
  if (!cropMode.value || !selectionStart) return
  moveCropSelection(event)
  selectionStart = null
}

/** 把图片内点按换算成原图坐标；详情态和新图编辑态共用同一套锚点数据。 */
function addAnchorAtClientPoint(clientX: number, clientY: number): void {
  if (cropMode.value || anchorEditorOpen.value) return
  const bounds = previewCanvas.value?.getBoundingClientRect()
  if (!bounds) return
  if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return
  const point = { x: Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width)), y: Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height)) }
  const source = viewToSource(point, documentData.value)
  anchorDraft.value = { id: null, x: source.x, y: source.y, note: '' }
  toolPanel.value = null
  syncPropertiesQuery(false)
  anchorEditorOpen.value = true
}

/** 详情单指点击负责水印定位或添加锚点；双指放大由独立查看层承接。 */
function onStageClick(event: MouseEvent): void {
  if (anchorEditorOpen.value) {
    closeAnchorEditor()
    return
  }
  if (suppressPreviewClick) {
    suppressPreviewClick = false
    return
  }
  if (watermarkMode.value) {
    // 水印本体的拖动/点击已停止冒泡；其余画布点击都用于放置或移动水印。
    if (!(event.target instanceof Element) || !event.target.closest('.image-watermark')) {
      placeWatermarkAtClientPoint(event.clientX, event.clientY)
    }
    return
  }
  if (isExisting.value && !isEditing.value) {
    if (zoomActive.value) return
    addAnchorAtClientPoint(event.clientX, event.clientY)
    return
  }
  if (!anchorMode.value || cropMode.value) return
  addAnchorAtClientPoint(event.clientX, event.clientY)
}

/** 将当前详情画布像素同步复制到全屏层；快照只存在于页面内存，不转存或上传。 */
function prepareZoomSnapshot(): ZoomRect | null {
  const canvas = previewCanvas.value
  const shell = zoomShell.value
  const target = zoomCanvas.value
  if (!canvas || !shell || !target || isEditing.value) return null
  const snapshot = copyVisibleImage(canvas)
  const bounds = canvas.getBoundingClientRect()
  if (!snapshot || !bounds.width || !bounds.height) {
    if (snapshot) releaseCanvas(snapshot)
    return null
  }
  target.width = snapshot.width
  target.height = snapshot.height
  target.getContext('2d')?.drawImage(snapshot, 0, 0)
  releaseCanvas(snapshot)
  const origin = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
  Object.assign(shell.style, {
    left: `${origin.left}px`,
    top: `${origin.top}px`,
    width: `${origin.width}px`,
    height: `${origin.height}px`,
    transform: 'translate3d(0, 0, 0) scale(1)',
  })
  shell.style.setProperty('--zoom-anchor-inverse', '1')
  return origin
}

/** 全屏锚点保持稳定的屏幕尺寸，只随图片位置移动；反向缩放抵消画布容器的放大。 */
function updateZoomAnchorScale(scale: number): void {
  zoomShell.value?.style.setProperty('--zoom-anchor-inverse', String(1 / Math.max(1, scale)))
}

/** 直接修改合成层变换，让手势移动期间不触发 Vue 重渲染和布局。 */
function applyZoomFrame(frame: PinchFrame): void {
  const shell = zoomShell.value
  const layer = zoomLayer.value
  if (!shell || !layer) return
  shell.style.transform = `translate3d(${frame.x}px, ${frame.y}px, 0) scale(${frame.scale})`
  layer.style.backgroundColor = `rgb(0 0 0 / ${Math.min(0.98, frame.progress * 0.98)})`
  updateZoomAnchorScale(frame.scale)
}

/** 全屏内的当前缩放/位置；首次进入时从全屏基准帧开始。 */
function currentFullscreenFrame(): FullscreenFrame | null {
  if (zoomViewFrame) return { ...zoomViewFrame }
  const settled = zoomSettledFrame
  return settled ? { scale: settled.scale, x: settled.x, y: settled.y } : null
}

/** 全屏手势直接写合成层，保留自由缩放位置；背景始终为全屏暗色。 */
function applyFullscreenFrame(frame: FullscreenFrame): void {
  const shell = zoomShell.value
  const layer = zoomLayer.value
  if (!shell || !layer) return
  zoomViewFrame = { ...frame }
  shell.style.transform = `translate3d(${frame.x}px, ${frame.y}px, 0) scale(${frame.scale})`
  layer.style.backgroundColor = 'rgb(0 0 0 / 98%)'
  updateZoomAnchorScale(frame.scale)
}

/** 拖动/缩放后阻止随后合成的 click 再次关闭查看器；轻点不设置抑制。 */
function suppressFullscreenClick(): void {
  zoomClickSuppressed = true
  if (zoomClickTimer) clearTimeout(zoomClickTimer)
  zoomClickTimer = setTimeout(() => { zoomClickSuppressed = false }, 400)
}

/** 点击全屏图片或背景关闭；刚完成拖动或缩放时忽略这次合成 click。 */
function onZoomLayerClick(): void {
  if (!zoomFullscreen.value || zoomClosing) return
  if (zoomClickSuppressed) return
  closeInspirationViewer()
}

function onZoomImageClick(): void {
  if (!zoomFullscreen.value || zoomClosing) return
  if (zoomClickSuppressed) return
  closeInspirationViewer()
}

/** 全屏期间锁定页面滚动，关闭时恢复进入查看器前的原始值，避免覆盖其他弹层设置。 */
function setZoomBodyLocked(locked: boolean): void {
  const className = 'inspiration-zoom-open'
  if (locked && !document.body.classList.contains(className)) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.body.classList.add(className)
  } else if (!locked && document.body.classList.contains(className)) {
    document.body.style.overflow = previousBodyOverflow
    document.body.classList.remove(className)
    previousBodyOverflow = ''
  }
}

/** 清空全屏快照和合成层状态；临时画布显式归零，避免连续手势积累大图内存。 */
function resetZoomViewer(): void {
  const shell = zoomShell.value
  const layer = zoomLayer.value
  if (shell) gsap.killTweensOf(shell)
  if (layer) gsap.killTweensOf(layer)
  if (shell) {
    shell.style.transform = ''
    shell.style.removeProperty('--zoom-anchor-inverse')
  }
  if (layer) layer.style.backgroundColor = 'transparent'
  const canvas = zoomCanvas.value
  if (canvas) {
    canvas.width = 0
    canvas.height = 0
  }
  zoomActive.value = false
  zoomFullscreen.value = false
  zoomClosing = false
  zoomOrigin = null
  zoomStart = null
  zoomLastFrame = null
  zoomSettledFrame = null
  zoomViewFrame = null
  fullscreenGesture = null
  mouseGesture = null
  window.removeEventListener('mousemove', moveFullscreenMouse)
  window.removeEventListener('mouseup', endFullscreenMouse)
  zoomClickSuppressed = false
  if (zoomClickTimer) clearTimeout(zoomClickTimer)
  zoomClickTimer = undefined
  setZoomBodyLocked(false)
}

/** 放大未达到全屏时沿原轨迹收回；动画结束才释放快照。 */
function restoreZoomViewer(): void {
  const shell = zoomShell.value
  const layer = zoomLayer.value
  if (!shell || !layer) { resetZoomViewer(); return }
  zoomClosing = true
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.01 : 0.2
  gsap.killTweensOf([shell, layer])
  gsap.to(shell, {
    x: 0,
    y: 0,
    scale: 1,
    duration,
    ease: 'power2.out',
    onUpdate: () => updateZoomAnchorScale(Number(gsap.getProperty(shell, 'scale'))),
  })
  gsap.to(layer, { backgroundColor: 'rgb(0 0 0 / 0)', duration, ease: 'power2.out', onComplete: resetZoomViewer })
}

/** 手指抬起时已达到全屏阈值就保留大图；否则完整倒放回详情画布原位置。 */
function endPreviewPinch(event?: TouchEvent): void {
  if (event?.type === 'touchcancel') cancelDetailSwipe()
  else if (event) endDetailSwipe(event)
  detailImageLongPress.cancel()
  if (!zoomStart || !zoomOrigin) return
  const start = zoomStart
  const frame = zoomLastFrame
  zoomStart = null
  zoomLastFrame = null
  suppressPreviewClick = true
  window.setTimeout(() => { suppressPreviewClick = false }, 400)
  if (!frame || frame.progress < PINCH_FULLSCREEN_THRESHOLD) {
    restoreZoomViewer()
    return
  }
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const settled = pinchZoomFrame(
    zoomOrigin,
    viewport,
    start,
    { distance: frame.targetScale * start.distance, x: viewport.width / 2, y: viewport.height / 2 },
  )
  const shell = zoomShell.value
  const layer = zoomLayer.value
  const settledFrame = {
    ...settled,
    scale: Math.max(frame.scale, settled.scale),
    progress: 1,
  }
  zoomSettledFrame = settledFrame
  zoomViewFrame = { scale: settledFrame.scale, x: settledFrame.x, y: settledFrame.y }
  if (shell && layer) {
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.01 : 0.12
    gsap.to(shell, {
      x: settledFrame.x,
      y: settledFrame.y,
      scale: settledFrame.scale,
      duration,
      ease: 'power2.out',
      overwrite: true,
      onUpdate: () => updateZoomAnchorScale(Number(gsap.getProperty(shell, 'scale'))),
    })
    gsap.to(layer, { backgroundColor: 'rgb(0 0 0 / 98%)', duration, ease: 'power2.out', overwrite: true })
  }
  zoomFullscreen.value = true
  setZoomBodyLocked(true)
  void nextTick(() => zoomCloseButton.value?.focus())
}

/** 开始双指手势时同步复制真实画布像素，首帧就与用户手指位置对齐。 */
function beginPreviewPinch(event: TouchEvent): void {
  beginDetailSwipe(event)
  if (event.touches.length === 2) {
    // 第二指落下即从翻页切换为捏合：放弃本次翻页手势并收起半页位移，避免缩放时图片停在一侧。
    detailSwipeGesture = null
    abortDetailPagerDrag()
    detailImageLongPress.cancel()
  }
  else if (event.touches.length === 1 && isExisting.value && !isEditing.value
    && !watermarkMode.value && !anchorEditorOpen.value
    && (event.target as Element)?.closest('.editor-canvas')) {
    const touch = event.touches[0]
    if (touch) detailImageLongPress.start(touch.clientX, touch.clientY)
  }
  if (isEditing.value || zoomActive.value || anchorEditorOpen.value || watermarkMode.value || event.touches.length !== 2) return
  const origin = prepareZoomSnapshot()
  if (!origin) return
  event.preventDefault()
  const first = { x: event.touches[0]!.clientX, y: event.touches[0]!.clientY }
  const second = { x: event.touches[1]!.clientX, y: event.touches[1]!.clientY }
  zoomOrigin = origin
  zoomStart = {
    distance: pointDistance(first, second),
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
  }
  zoomLastFrame = null
  zoomSettledFrame = null
  zoomClosing = false
  zoomFullscreen.value = false
  zoomActive.value = true
  zoomLayer.value?.classList.add('is-active')
  applyZoomFrame({ scale: 1, x: 0, y: 0, progress: 0, targetScale: 1 })
}

/** 手势每一帧都按当前双指距离更新缩放、位置和背景，不等待阈值再跳转全屏。 */
function movePreviewPinch(event: TouchEvent): void {
  moveDetailSwipe(event)
  if (event.touches.length === 1) {
    const touch = event.touches[0]
    if (touch) detailImageLongPress.move(touch.clientX, touch.clientY)
    return
  }
  if (event.touches.length === 2) detailImageLongPress.cancel()
  if (!zoomOrigin || !zoomStart || event.touches.length !== 2) return
  event.preventDefault()
  const first = { x: event.touches[0]!.clientX, y: event.touches[0]!.clientY }
  const second = { x: event.touches[1]!.clientX, y: event.touches[1]!.clientY }
  const current = {
    distance: pointDistance(first, second),
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
  }
  const frame = pinchZoomFrame(zoomOrigin, { width: window.innerWidth, height: window.innerHeight }, zoomStart, current)
  zoomLastFrame = frame
  applyZoomFrame(frame)
}

/** 全屏后支持单指拖动和再次双指缩放；触摸开始先记录单指平移，第二指加入时切换为缩放。 */
function beginFullscreenPinch(event: TouchEvent): void {
  if (!zoomFullscreen.value || zoomClosing || !zoomOrigin || !zoomSettledFrame) return
  const frame = currentFullscreenFrame()
  if (!frame || event.touches.length < 1) return
  if (event.touches.length === 1) {
    const touch = event.touches[0]!
    fullscreenGesture = {
      mode: 'pan', startX: touch.clientX, startY: touch.clientY, startFrame: frame, moved: false, startedAt: Date.now(),
    }
    return
  }
  if (event.touches.length !== 2) return
  event.preventDefault()
  const first = { x: event.touches[0]!.clientX, y: event.touches[0]!.clientY }
  const second = { x: event.touches[1]!.clientX, y: event.touches[1]!.clientY }
  fullscreenGesture = {
    mode: 'pinch',
    start: { distance: pointDistance(first, second), x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    startFrame: frame,
    lastFrame: frame,
    startedAt: Date.now(),
  }
  suppressFullscreenClick()
}

/** 单指拖动按位移平移；双指缩放围绕手势中心并连续更新，缩到接近原图时立即退出。 */
function moveFullscreenPinch(event: TouchEvent): void {
  if (!zoomFullscreen.value || zoomClosing || !zoomOrigin || !fullscreenGesture) return
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  if (event.touches.length === 2 && fullscreenGesture.mode === 'pinch') {
    event.preventDefault()
    const first = { x: event.touches[0]!.clientX, y: event.touches[0]!.clientY }
    const second = { x: event.touches[1]!.clientX, y: event.touches[1]!.clientY }
    const current = {
      distance: pointDistance(first, second),
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    }
    const frame = fullscreenPinchFrame(zoomOrigin, viewport, fullscreenGesture.startFrame, fullscreenGesture.start, current)
    fullscreenGesture.lastFrame = frame
    applyFullscreenFrame(frame)
    suppressFullscreenClick()
    if (frame.scale <= PINCH_RETURN_SCALE) {
      fullscreenGesture = null
      closeInspirationViewer()
    }
    return
  }
  if (event.touches.length === 1 && fullscreenGesture.mode === 'pan') {
    event.preventDefault()
    const touch = event.touches[0]!
    const dx = touch.clientX - fullscreenGesture.startX
    const dy = touch.clientY - fullscreenGesture.startY
    if (Math.hypot(dx, dy) > 3) fullscreenGesture.moved = true
    applyFullscreenFrame(panFullscreenFrame(zoomOrigin, viewport, fullscreenGesture.startFrame, dx, dy))
    if (fullscreenGesture.moved) suppressFullscreenClick()
  }
}

/** 抬手保留当前缩放和位置；轻点图片关闭，双指缩到原图附近也关闭。 */
function endFullscreenPinch(): void {
  const gesture = fullscreenGesture
  if (!gesture) return
  if (gesture.mode === 'pinch') {
    if (gesture.lastFrame.scale <= PINCH_RETURN_SCALE) {
      fullscreenGesture = null
      closeInspirationViewer()
      return
    }
    // 双指先后抬起时不再把剩余单指当轻点，否则第二根手指抬起会误触发退出。
    fullscreenGesture = null
    suppressFullscreenClick()
    return
  }
  fullscreenGesture = null
  if (gesture.moved) { suppressFullscreenClick(); return }
  // 轻点图片或背景都退出全屏；这里不依赖浏览器是否合成 click。
  if (Date.now() - gesture.startedAt < 350) closeInspirationViewer()
}

/** 系统取消触摸或鼠标移出时只清理手势，不把取消误判为点击退出。 */
function cancelFullscreenPinch(): void {
  fullscreenGesture = null
  mouseGesture = null
  window.removeEventListener('mousemove', moveFullscreenMouse)
  window.removeEventListener('mouseup', endFullscreenMouse)
}

/** 鼠标拖动平移全屏图片，滚轮围绕指针缩放；点击图片仍由 onZoomImageClick 关闭。 */
function beginFullscreenMouse(event: MouseEvent): void {
  if (!zoomFullscreen.value || zoomClosing || event.button !== 0) return
  if ((event.target as Element)?.closest('button')) return
  const frame = currentFullscreenFrame()
  if (!frame) return
  mouseGesture = { startX: event.clientX, startY: event.clientY, startFrame: frame, moved: false }
  window.addEventListener('mousemove', moveFullscreenMouse)
  window.addEventListener('mouseup', endFullscreenMouse, { once: true })
}

function moveFullscreenMouse(event: MouseEvent): void {
  if (!mouseGesture || !zoomOrigin) return
  const dx = event.clientX - mouseGesture.startX
  const dy = event.clientY - mouseGesture.startY
  if (Math.hypot(dx, dy) > 3) mouseGesture.moved = true
  applyFullscreenFrame(panFullscreenFrame(zoomOrigin, { width: window.innerWidth, height: window.innerHeight }, mouseGesture.startFrame, dx, dy))
  if (mouseGesture.moved) suppressFullscreenClick()
}

function endFullscreenMouse(): void {
  window.removeEventListener('mousemove', moveFullscreenMouse)
  const moved = mouseGesture?.moved ?? false
  mouseGesture = null
  if (moved) suppressFullscreenClick()
}

/** 桌面滚轮缩放围绕指针位置；滚到接近原图时退出全屏。 */
function onFullscreenWheel(event: WheelEvent): void {
  if (!zoomFullscreen.value || zoomClosing || !zoomOrigin) return
  const frame = currentFullscreenFrame()
  if (!frame) return
  event.preventDefault()
  const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
  const next = zoomFullscreenAt(
    zoomOrigin,
    { width: window.innerWidth, height: window.innerHeight },
    frame,
    event.clientX,
    event.clientY,
    frame.scale * factor,
  )
  applyFullscreenFrame(next)
  suppressFullscreenClick()
  if (next.scale <= PINCH_RETURN_SCALE) closeInspirationViewer()
}

/** 属性面板的键盘/鼠标入口复用同一快照和 GSAP 轨迹，桌面端也能完整查看大图。 */
function openFullscreenFromToolbar(): void {
  // 全屏层低于锚点编辑条，先收起正在输入的锚点，避免底部编辑条压在全屏层上。
  closeAnchorEditor()
  syncPropertiesQuery(false)
  toolPanel.value = null
  const origin = prepareZoomSnapshot()
  const shell = zoomShell.value
  const layer = zoomLayer.value
  if (!origin || !shell || !layer) return
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const targetScale = pinchTargetScale(origin, viewport)
  const target = pinchZoomFrame(
    origin,
    viewport,
    { distance: 1, x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 },
    { distance: targetScale, x: viewport.width / 2, y: viewport.height / 2 },
  )
  zoomOrigin = origin
  zoomSettledFrame = { ...target, progress: 1 }
  zoomViewFrame = { scale: target.scale, x: target.x, y: target.y }
  zoomActive.value = true
  zoomFullscreen.value = true
  zoomClosing = false
  zoomLayer.value?.classList.add('is-active')
  setZoomBodyLocked(true)
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.01 : 0.28
  gsap.killTweensOf([shell, layer])
  gsap.to(shell, {
    x: target.x,
    y: target.y,
    scale: target.scale,
    duration,
    ease: 'power2.out',
    onUpdate: () => updateZoomAnchorScale(Number(gsap.getProperty(shell, 'scale'))),
  })
  gsap.to(layer, { backgroundColor: 'rgb(0 0 0 / 98%)', duration, ease: 'power2.out', onComplete: () => { void nextTick(() => zoomCloseButton.value?.focus()) } })
}

/** 关闭全屏时按同一来源矩形收回，随后释放临时快照和页面滚动锁。 */
function closeInspirationViewer(): void {
  if (!zoomFullscreen.value || zoomClosing) return
  zoomFullscreen.value = false
  restoreZoomViewer()
}

/** 键盘用户聚焦预览画布并按 Enter/Space 时，在画面中心添加备注锚点。 */
function addAnchorAtCenter(): void {
  if (watermarkMode.value || cropMode.value || (isEditing.value && !anchorMode.value) || (!isEditing.value && !isExisting.value)) return
  const source = viewToSource({ x: 0.5, y: 0.5 }, documentData.value)
  anchorDraft.value = { id: null, x: source.x, y: source.y, note: '' }
  toolPanel.value = null
  syncPropertiesQuery(false)
  anchorEditorOpen.value = true
}

/** 把已保存锚点载入底部小输入条，供用户修改或删除。 */
function editAnchor(anchor: ImageAnchor): void {
  toolPanel.value = null
  syncPropertiesQuery(false)
  // 只复制持久化字段；可见锚点对象还带有 index、left/top 等展示字段，不能写回文档。
  anchorDraft.value = {
    id: anchor.id,
    x: anchor.x,
    y: anchor.y,
    note: anchor.note,
    ...(anchor.label_scale !== undefined ? { label_scale: anchor.label_scale } : {}),
  }
  anchorEditorOpen.value = true
}

/** 关闭锚点小输入条同时清除尚未提交的草稿点位，避免图片上残留临时标记。 */
function closeAnchorEditor(): void {
  anchorEditorOpen.value = false
  anchorDraft.value = null
  error.value = ''
}

/** 在预览画布上拖动锚点时即时更新叠层位置，抬起指针后只提交一条可撤销历史。 */
function beginAnchorMove(event: PointerEvent, anchor: ImageAnchor): void {
  if (anchorMode.value || cropMode.value || anchorEditorOpen.value || event.button !== 0) return
  // 文字块可能很宽，记录拖动起点的画布坐标后按位移计算，避免按下瞬间把锚点吸到手指位置。
  const position = anchorToView(anchor, documentData.value)
  movingAnchor.value = {
    anchorId: anchor.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    viewX: position.x,
    viewY: position.y,
    x: anchor.x,
    y: anchor.y,
    moved: false,
  }
  const target = event.currentTarget
  if (target instanceof HTMLElement) {
    try { target.setPointerCapture(event.pointerId) } catch { /* 浏览器失焦时交由 pointercancel 清除临时状态。 */ }
  }
}

/** 将捕获到的指针坐标反算为原图坐标；最小拖动阈值避免把普通点按误判为移动。 */
function updateAnchorMove(event: PointerEvent): void {
  const draft = movingAnchor.value
  const canvas = previewCanvas.value
  if (!draft || draft.pointerId !== event.pointerId || !canvas) return
  const moved = draft.moved || Math.hypot(event.clientX - draft.startX, event.clientY - draft.startY) >= 4
  if (!moved) return
  const bounds = canvas.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return
  // 使用相对位移而不是绝对指针位置，文字块在手指下方不会再发生跳动。
  const point = {
    x: Math.max(0, Math.min(1, draft.viewX + (event.clientX - draft.startX) / bounds.width)),
    y: Math.max(0, Math.min(1, draft.viewY + (event.clientY - draft.startY) / bounds.height)),
  }
  const source = viewToSource(point, documentData.value)
  movingAnchor.value = { ...draft, x: source.x, y: source.y, moved: true }
}

/** 提交已完成的拖动；不移动时保留原有点击编辑备注行为。 */
function finishAnchorMove(event: PointerEvent): void {
  updateAnchorMove(event)
  const draft = movingAnchor.value
  if (!draft || draft.pointerId !== event.pointerId) return
  movingAnchor.value = null
  if (!draft.moved) return

  suppressAnchorClick = true
  window.setTimeout(() => { suppressAnchorClick = false }, 0)
  const anchors = documentData.value.anchors.map(anchor => anchor.id === draft.anchorId
    ? { ...anchor, x: draft.x, y: draft.y }
    : anchor)
  if (JSON.stringify(anchors) !== JSON.stringify(documentData.value.anchors)) {
    commit({ ...documentData.value, anchors })
    if (isExisting.value && !isEditing.value) void persistDetailAnchor(detailLocalRevision)
  }
}

/** 取消被系统打断的触控手势，不将不完整的锚点位置写入文档。 */
function cancelAnchorMove(event: PointerEvent): void {
  if (movingAnchor.value?.pointerId === event.pointerId) movingAnchor.value = null
}

/** 开始拖动锚点文字右下角的缩放手柄；手势不进入锚点拖动，避免同时改变坐标。 */
function beginAnchorLabelResize(event: PointerEvent, anchor: ImageAnchor): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  const startScale = clampAnchorLabelScale(anchor.label_scale ?? 1)
  resizingAnchor.value = {
    anchorId: anchor.id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startScale,
    scale: startScale,
  }
  try { target.setPointerCapture(event.pointerId) } catch { /* 浏览器失焦时由 pointercancel 清理临时状态。 */ }
}

/** 右下拖动放大文字、左上拖动缩小；只在本地更新预览，不写入历史。 */
function updateAnchorLabelResize(event: PointerEvent): void {
  const draft = resizingAnchor.value
  if (!draft || draft.pointerId !== event.pointerId) return
  const delta = (event.clientX - draft.startX + event.clientY - draft.startY) / 160
  const scale = clampAnchorLabelScale(draft.startScale + delta)
  if (scale !== draft.scale) resizingAnchor.value = { ...draft, scale }
}

/** 指针抬起后提交一条可撤销的文字倍率修改，详情态同步自动保存。 */
function finishAnchorLabelResize(event: PointerEvent): void {
  updateAnchorLabelResize(event)
  const draft = resizingAnchor.value
  if (!draft || draft.pointerId !== event.pointerId) return
  resizingAnchor.value = null
  applyAnchorLabelScale(draft.anchorId, draft.scale)
}

/** 系统打断缩放手势时丢弃预览倍率，保持原有文字大小。 */
function cancelAnchorLabelResize(event: PointerEvent): void {
  if (resizingAnchor.value?.pointerId === event.pointerId) resizingAnchor.value = null
}

/** 将单个锚点的文字倍率写入文档；详情态自动保存，编辑态仍由统一保存按钮提交。 */
function applyAnchorLabelScale(anchorId: string, scale: number): void {
  const current = documentData.value.anchors.find(anchor => anchor.id === anchorId)
  if (!current || Math.abs(clampAnchorLabelScale(current.label_scale ?? 1) - scale) < 0.001) return
  const anchors = documentData.value.anchors.map(anchor => anchor.id === anchorId ? { ...anchor, label_scale: scale } : anchor)
  commit({ ...documentData.value, anchors })
  if (anchorDraft.value?.id === anchorId) anchorDraft.value = { ...anchorDraft.value, label_scale: scale }
  if (isExisting.value && !isEditing.value) void persistDetailAnchor(detailLocalRevision)
}

/** 键盘用户聚焦缩放手柄后用方向键调整文字大小。 */
function resizeAnchorLabelByKeyboard(anchor: ImageAnchor, direction: -1 | 1): void {
  applyAnchorLabelScale(anchor.id, clampAnchorLabelScale((anchor.label_scale ?? 1) + direction * 0.05))
}

/** 点击已保存锚点进入文字编辑；裁切和水印模式不抢占画布手势。 */
function handleAnchorClick(anchor: ImageAnchor): void {
  if (suppressAnchorClick) { suppressAnchorClick = false; return }
  if (cropMode.value || watermarkMode.value) return
  editAnchor(anchor)
}

/** 键盘聚焦的锚点可用方向键微调，Shift 配合方向键按较大步幅移动。 */
function moveAnchorByKeyboard(anchor: ImageAnchor, event: KeyboardEvent): void {
  const step = event.shiftKey ? 0.05 : 0.01
  const delta = event.key === 'ArrowLeft' ? { x: -step, y: 0 }
    : event.key === 'ArrowRight' ? { x: step, y: 0 }
      : event.key === 'ArrowUp' ? { x: 0, y: -step }
        : { x: 0, y: step }
  const current = documentData.value.anchors.find(item => item.id === anchor.id)
  if (!current) return
  const position = anchorToView(current, documentData.value)
  const source = viewToSource({
    x: Math.max(0, Math.min(1, position.x + delta.x)),
    y: Math.max(0, Math.min(1, position.y + delta.y)),
  }, documentData.value)
  if (Math.abs(source.x - current.x) < 0.0001 && Math.abs(source.y - current.y) < 0.0001) return
  const anchors = documentData.value.anchors.map(item => item.id === current.id ? { ...item, ...source } : item)
  commit({ ...documentData.value, anchors })
  if (isExisting.value && !isEditing.value) void persistDetailAnchor(detailLocalRevision)
}

/** 详情态的锚点修改立即写回现有文档接口；失败保留本地标记并从顶部提示用户重试。 */
async function persistDetailAnchor(expectedRevision: number): Promise<boolean> {
  if (!isExisting.value || isEditing.value) return true
  anchorSaving.value = true
  try {
    const updated = await queueDetailWrite(editorDataForSave())
    mergePersistedDocument(updated, expectedRevision)
    showTopNotice(t('editor.anchorSaved'), 'success')
    return true
  } catch (cause) {
    showTopNotice(localError(cause, t('editor.anchorSaveFailed')), 'error')
    return false
  } finally {
    anchorSaving.value = false
  }
}

/** 从锚点列表或备注对话框删除指定锚点，操作写入历史并在详情态自动保存。 */
function deleteAnchorById(id: string): void {
  commit({ ...documentData.value, anchors: documentData.value.anchors.filter(anchor => anchor.id !== id) })
  const expectedRevision = detailLocalRevision
  if (anchorDraft.value?.id === id) {
    anchorEditorOpen.value = false
    anchorDraft.value = null
  }
  error.value = ''
  void persistDetailAnchor(expectedRevision)
}

/** 底部编辑条上的显式删除按钮；与列表删除共用同一历史和自动保存流程。 */
function deleteCurrentAnchor(): void {
  const id = anchorDraft.value?.id
  if (id) deleteAnchorById(id)
}

/** 新增或更新锚点；文字为空时不自动删除，必须使用显式删除按钮。 */
async function saveAnchor(): Promise<void> {
  if (!anchorDraft.value) return
  const note = anchorDraft.value.note.trim()
  if (!hasAnchorNoteContent(anchorDraft.value.note)) {
    // 新建时直接完成空白草稿；已有锚点仍保留显式删除语义，避免误删用户内容。
    if (!anchorDraft.value.id) {
      closeAnchorEditor()
      return
    }
    error.value = t('editor.anchorNoteRequired')
    return
  }
  const draft = { ...anchorDraft.value, note }
  const next = { ...documentData.value, anchors: [...documentData.value.anchors] }
  const existingId = draft.id
  if (existingId) next.anchors = next.anchors.map(anchor => anchor.id === existingId ? { ...draft, id: existingId } : anchor)
  else next.anchors.push({ ...draft, id: makeAnchorId() })
  commit(next)
  const expectedRevision = detailLocalRevision
  anchorEditorOpen.value = false
  anchorDraft.value = null
  error.value = ''
  await persistDetailAnchor(expectedRevision)
}

/** 生成锚点 ID；旧浏览器缺少 randomUUID 时使用本地随机回退。 */
function makeAnchorId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `anchor-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** 进入水印模式；属性面板保持原详情状态，水印只存在于本页内存，不写入图片文档。 */
function startWatermarkMode(): void {
  if (!sourceCanvas.value || isEditing.value) return
  // 锚点编辑条层级高于水印操作条，进入水印前必须先收起，避免遮挡取消/导出按钮。
  closeAnchorEditor()
  anchorMode.value = false
  cropMode.value = false
  syncPropertiesQuery(false)
  toolPanel.value = null
  watermarkMode.value = true
  watermarkDraft.value = null
  error.value = ''
}

/** 退出水印模式并清空临时预览；取消或导出成功后都回到普通详情态。 */
function exitWatermarkMode(): void {
  watermarkMode.value = false
  watermarkDraft.value = null
  watermarkMoving.value = null
}

/** 复用离屏上下文测量当前水印文字相对预览画布的宽高，避免拖到边缘后导出被裁掉半个字。 */
let watermarkMeasureContext: CanvasRenderingContext2D | null = null
function watermarkHalfRatios(scale: number): { halfWidth: number; halfHeight: number } {
  const displayWidth = Math.max(1, displayDimensions.value.width)
  const displayHeight = Math.max(1, displayDimensions.value.height)
  const fontSize = watermarkPreviewFontSize(displayHeight, scale)
  watermarkMeasureContext ??= document.createElement('canvas').getContext('2d')
  if (!watermarkMeasureContext) return { halfWidth: 0, halfHeight: 0 }
  watermarkMeasureContext.font = `700 ${fontSize}px ${UI_FONT_STACK}`
  const textWidth = watermarkMeasureContext.measureText(t('common.brand')).width
  return { halfWidth: textWidth / displayWidth / 2, halfHeight: (fontSize * 0.6) / displayHeight }
}

/** 点击画布选择水印位置；只有落在图片内才生效，重复点击会移动既有水印。 */
function placeWatermarkAtClientPoint(clientX: number, clientY: number): void {
  const bounds = previewCanvas.value?.getBoundingClientRect()
  if (!bounds || !bounds.width || !bounds.height) return
  if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return
  const scale = watermarkDraft.value?.scale ?? DEFAULT_WATERMARK_SCALE
  const ratios = watermarkHalfRatios(scale)
  watermarkDraft.value = {
    ...clampWatermarkPlacement(
      (clientX - bounds.left) / bounds.width,
      (clientY - bounds.top) / bounds.height,
      ratios.halfWidth,
      ratios.halfHeight,
    ),
    scale,
  }
}

/** 拖动水印本体微调位置；记录起点后按位移移动，避免按下时文字中心跳到手指位置。 */
function beginWatermarkMove(event: PointerEvent): void {
  const placement = watermarkDraft.value
  if (!placement) return
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  watermarkMoving.value = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    viewX: placement.x,
    viewY: placement.y,
  }
  try { target.setPointerCapture(event.pointerId) } catch { /* 浏览器失焦时由 pointercancel 清理临时状态。 */ }
}

/** 按画布实际边界反算水印归一化坐标，避免旋转或缩放后位置漂移。 */
function moveWatermark(event: PointerEvent): void {
  const moving = watermarkMoving.value
  const placement = watermarkDraft.value
  const bounds = previewCanvas.value?.getBoundingClientRect()
  if (!moving || !placement || moving.pointerId !== event.pointerId || !bounds?.width || !bounds.height) return
  const ratios = watermarkHalfRatios(placement.scale)
  watermarkDraft.value = {
    ...clampWatermarkPlacement(
      moving.viewX + (event.clientX - moving.startX) / bounds.width,
      moving.viewY + (event.clientY - moving.startY) / bounds.height,
      ratios.halfWidth,
      ratios.halfHeight,
    ),
    scale: placement.scale,
  }
}

function endWatermarkMove(event: PointerEvent): void {
  if (watermarkMoving.value?.pointerId === event.pointerId) watermarkMoving.value = null
}

/** 滑杆只调整预览倍率，导出时使用同一倍率绘制，保证所见即所得。 */
function updateWatermarkScale(value: number): void {
  if (!watermarkDraft.value) return
  const scale = clampWatermarkScale(value)
  const ratios = watermarkHalfRatios(scale)
  watermarkDraft.value = {
    ...clampWatermarkPlacement(watermarkDraft.value.x, watermarkDraft.value.y, ratios.halfWidth, ratios.halfHeight),
    scale,
  }
}

/** 按原文件实际 MIME 选择导出编码；带透明通道的格式保留 PNG，其余照片使用高质量 JPEG。 */
function exportImageFormat(sourceBlob?: Blob): { mime: 'image/png' | 'image/jpeg'; extension: 'png' | 'jpg' } {
  const mime = sourceBlob?.type.split(';')[0]?.trim().toLowerCase()
  if (mime && /^image\/(png|webp|gif|avif|bmp)$/.test(mime)) return { mime: 'image/png', extension: 'png' }
  const name = (record.value?.file_name || filename.value || '').toLowerCase()
  return /\.(png|webp|gif|avif|bmp)$/.test(name) ? { mime: 'image/png', extension: 'png' } : { mime: 'image/jpeg', extension: 'jpg' }
}

/** 将画布编码为 Blob；编码失败交给页面提示，不静默返回空文件。 */
function encodeExportCanvas(canvas: HTMLCanvasElement, mime: string): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('canvas_encode_failed')),
    mime,
    mime === 'image/jpeg' ? 0.96 : undefined,
  ))
}

/** 优先读取独立原图；历史记录原图 key 被清理或不可读时回退到当前工作图。 */
async function loadExportSourceBlob(workKey: string): Promise<Blob> {
  const preferred = exportSourceKey(documentData.value, workKey)
  if (preferred !== workKey) {
    try {
      return await api.download(preferred)
    } catch { /* 历史原图可能已被后台清理，继续使用仍可访问的工作图。 */ }
  }
  if (loadedImageBlob.value && loadedImageKey.value === workKey) return loadedImageBlob.value
  return api.download(workKey)
}

/**
 * 在原图尺寸上重新绘制编辑结果。
 *
 * 原图解码失败时回退到当前预览画布，确保已能查看的图片仍可导出，而不是因为
 * 设备内存不足同时又让整个保存流程失败。
 */
async function renderExportCanvas(sourceBlob: Blob): Promise<HTMLCanvasElement> {
  let exportSource: HTMLCanvasElement | null = null
  let ownsExportSource = false
  try {
    const decoded = await decodeImageForExport(sourceBlob)
    exportSource = decoded.canvas
    ownsExportSource = true
  } catch {
    exportSource = sourceCanvas.value
  }
  if (!exportSource) throw new Error('export_source_unavailable')
  try {
    const output = renderDocumentPreview(exportSource, documentData.value)
    const context = output.getContext('2d')
    if (!context) throw new Error('canvas_unavailable')
    drawDocumentAnchors(context, documentData.value, output.width, output.height, anchorDisplayStore.size / 100)
    if (watermarkMode.value && watermarkDraft.value) {
      drawWatermark(context, t('common.brand'), watermarkDraft.value, output.width, output.height)
    }
    return output
  } finally {
    if (ownsExportSource) releaseCanvas(exportSource)
  }
}

/**
 * 导出当前旋转、裁切、色彩调整和图片锚点合成后的新图片。
 *
 * 锚点使用预览层的相对位置和显示比例重新绘制到像素中，确保导出图片仍保留
 * 当前可见的标题与描述。无视觉编辑时直接导出原始文件字节；需要重绘时优先
 * 读取 `source_image_key` 原图并按原图尺寸渲染。保存与媒体生成分阶段处理，
 * 成功后的页面收尾不会被误报为导出失败。
 */
async function exportEditedImage(withWatermark: boolean): Promise<void> {
  const source = sourceCanvas.value
  const workKey = record.value?.image_key
  if (!source || !workKey || exportingImage.value) return
  if (withWatermark && !watermarkDraft.value) return
  exportingImage.value = true
  error.value = ''
  let output: HTMLCanvasElement | null = null
  try {
    let blob: Blob
    let exportFilename: string
    try {
      const sourceBlob = await loadExportSourceBlob(workKey)
      const render = hasExportVisualChanges(documentData.value, withWatermark)
      const format = render ? exportImageFormat(sourceBlob) : originalExportFormat(sourceBlob, record.value?.file_name || filename.value)
      blob = render
        ? await encodeExportCanvas(output = await renderExportCanvas(sourceBlob), format.mime)
        : sourceBlob
      const stem = (record.value?.file_name || filename.value || 'image').replace(/\.[^.]+$/, '').trim() || 'image'
      exportFilename = `${stem}-${withWatermark ? 'watermark' : 'export'}.${format.extension}`
    } catch {
      showTopNotice(t('editor.exportFailed'), 'error')
      return
    }

    let result: 'saved' | 'shared' | 'cancelled' | 'accepted'
    try {
      result = await exportFile(blob, exportFilename, {
        successMessage: t('editor.exportSuccess'),
        androidImageHandoff: true,
      })
    } catch (cause) {
      // 平台层已经给出真实的保存错误；只补充非平台异常，不能再把自己的收尾当成保存失败。
      if (!(cause instanceof FileExportError)) showTopNotice(t('editor.exportFailed'), 'error')
      return
    }
    if (result !== 'saved' && result !== 'accepted') return
    try {
      // 保存已成功，页面收尾即使遇到路由或动画异常也不能覆盖成功结果。
      if (withWatermark) exitWatermarkMode()
      toolPanel.value = null
      // 导出后只关闭导出界面，保留当前照片查看页；属性面板历史记录通过原有关闭路径移除。
      syncPropertiesQuery(false)
    } catch { /* 媒体已保存，收尾失败不得提示导出失败。 */ }
  } finally {
    releaseCanvas(output)
    exportingImage.value = false
  }
}

/** 有锚点时先显示三选一确认；没有锚点则直接开始操作。 */
function prepareTransform(action: TransformAction): void {
  // 旋转和裁切回到画布执行，不能让工具浮窗遮住正在操作的预览。
  toolPanel.value = null
  if (documentData.value.anchors.length) transformDialog.value = action
  else performTransform(action, false)
}

function performTransform(action: TransformAction, clearAnchors: boolean): void {
  const base = { ...documentData.value, anchors: clearAnchors ? [] : [...documentData.value.anchors] }
  transformDialog.value = null
  if (action === 'rotate') {
    commit({ ...base, rotation: ((base.rotation + 90) % 360) as EditorDocument['rotation'] })
    return
  }
  if (action === 'reset') {
    commit({ ...base, crop: { x: 0, y: 0, width: 1, height: 1 } })
    cropMode.value = false
    cropSelection.value = null
    return
  }
  if (clearAnchors) commit(base)
  cropMode.value = true
  anchorMode.value = false
  cropSelection.value = null
}

/** 将屏幕选区映射回方向校正后的原图坐标并作为一条撤销命令保存。 */
function applyCrop(): void {
  const selection = cropSelection.value
  if (!selection || selection.width < 0.04 || selection.height < 0.04) { error.value = t('editor.cropTooSmall'); return }
  const crop = viewSelectionToSourceRect({ x: selection.x, y: selection.y }, { x: selection.x + selection.width, y: selection.y + selection.height }, documentData.value)
  commit({ ...documentData.value, crop })
  cropMode.value = false
  cropSelection.value = null
  error.value = ''
}

/** 取消当前裁切手势并移除临时选区，不改变已保存文档。 */
function cancelCrop(): void { cropMode.value = false; cropSelection.value = null; selectionStart = null }

/** 新图先上传原始字节，再上传独立预览副本，最后创建灵感图记录。 */
async function save(): Promise<void> {
  error.value = ''
  status.value = ''
  if (!isExisting.value && (!imageFile.value || !sourceCanvas.value)) { error.value = t('editor.imageRequired'); return }
  finishRgbChange()
  toolPanel.value = null
  saving.value = true
  try {
    if (isExisting.value) {
      busyPhase.value = t('editor.saving')
      const updated = await queueDetailWrite(editorDataForSave())
      record.value = updated
      documentData.value = parseDetailDocument(updated.data)
      history = new DocumentHistory(documentData.value)
      historyRevision.value += 1
      noteDraft.value = typeof documentData.value.image_note === 'string' ? documentData.value.image_note : ''
      notePersisted.value = noteDraft.value
      editSnapshot.value = ''
      isEditing.value = false
      anchorMode.value = false
      cropMode.value = false
      cropSelection.value = null
    } else {
      const file = imageFile.value!
      if (!uploadSourceKey) {
        busyPhase.value = t('editor.uploadingOriginal')
        uploadSourceKey = (await api.upload(file, file.name)).storekey
      }
      if (!uploadWorkKey) {
        busyPhase.value = t('editor.uploadingWorking')
        const working = await makeWorkingJpeg(sourceCanvas.value!)
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'inspiration'
        uploadWorkKey = (await api.upload(working, `${baseName}.jpg`)).storekey
      }
      busyPhase.value = t('editor.creatingRecord')
      const data = { ...documentData.value, source_image_key: uploadSourceKey }
      const created = await api.createInspiration(uploadWorkKey, file.name, data, imageMetadata.value ?? {
        source_file_size: file.size,
        extra: {},
      })
      await router.replace({ name: 'edit-inspiration', params: { id: created.business_id } })
    }
    status.value = t('editor.saved')
  } catch (cause) {
    error.value = localError(cause, t('editor.saveFailed'))
  } finally { saving.value = false; busyPhase.value = '' }
}

/** 按实际画布容器尺寸更新预览适配范围，并监听布局或屏幕旋转变化。 */
function observeStage(): void {
  if (!stageBox.value) return
  resizeObserver?.disconnect()
  const update = (width: number, height: number) => { fitBox.value = { width, height }; scheduleRender() }
  update(stageBox.value.clientWidth, stageBox.value.clientHeight)
  resizeObserver = new ResizeObserver(entries => {
    const box = entries[0]?.contentRect
    if (box) update(box.width, box.height)
  })
  resizeObserver.observe(stageBox.value)
}

/** 翻页交接：新图加载结束且画布绘制两帧后再收起预览覆盖层；加载失败则立即结束交接。 */
watch([loading, imageReady], ([isLoading, ready]) => {
  if (!detailPagerHandoff.value || isLoading) return
  if (!ready) { completeDetailHandoff(); return }
  const token = ++detailHandoffToken
  if (detailHandoffFrame) cancelAnimationFrame(detailHandoffFrame)
  detailHandoffFrame = requestAnimationFrame(() => {
    detailHandoffFrame = requestAnimationFrame(() => {
      detailHandoffFrame = 0
      if (token === detailHandoffToken && detailPagerHandoff.value) completeDetailHandoff()
    })
  })
})

/** 舞台进入/离开 DOM 时同步宽度，保证轨道按真实页宽定位。 */
watch(detailStageViewport, element => {
  detailViewportObserver?.disconnect()
  detailViewportObserver = null
  if (!element) return
  measureDetailViewport()
  if (typeof ResizeObserver !== 'undefined') {
    detailViewportObserver = new ResizeObserver(() => measureDetailViewport())
    detailViewportObserver.observe(element)
  }
})

/** 同一实例内路由参数切到相邻图片时重新加载；图库翻页来源保持轨道展开并交接预览，直接改地址则收起。 */
watch(itemId, async (id, previous) => {
  if (!id || !previous || id === previous) return
  const fromPager = detailPagerTurning.value
  syncDetailSequence()
  if (fromPager) {
    // 路由已指向目标图：轨道保持展开，基准位移归零（新当前页仍在同一屏幕位置）；等新画布绘制后再收起。
    detailPagerHandoff.value = true
    detailPagerAnimate.value = false
    detailPagerOffset.value = 0
    detailHandoffToken += 1
  } else {
    if (detailTurnTimer !== undefined) { clearTimeout(detailTurnTimer); detailTurnTimer = undefined }
    if (detailHandoffFrame) { cancelAnimationFrame(detailHandoffFrame); detailHandoffFrame = 0 }
    detailPagerHandoff.value = false
    detailPagerTurning.value = false
    detailPagerDragging.value = false
    detailPagerExpanded.value = false
    detailPagerOffset.value = 0
    detailTurnDelta = 0
    detailPagerAnimate.value = true
  }
  resetDetailForSwipeSwitch()
  ensureDetailNeighbors()
  await loadExisting()
})

onMounted(() => {
  syncDetailSequence()
  window.addEventListener('keydown', onDetailKeydown)
  observeStage()
  // 直接打开 ?panel=properties 时，浮层锚点要等右上角按钮挂载后才能定位。
  if (toolPanel.value === 'properties') {
    void nextTick(() => { toolAnchor.value = document.querySelector<HTMLElement>('.detail-more') ?? undefined })
  }
  if (isExisting.value) void loadExisting()
  else { isEditing.value = true; history = new DocumentHistory(documentData.value); historyRevision.value += 1 }
})

/** 通过页内返回或浏览器导航离开时，同样确认是否丢弃已有灵感图的未保存调整。 */
onBeforeRouteLeave(async to => {
  if (detailImageDeleted) return true
  if (deletingDetailImage.value) return false
  // 多步上传和图片保存尚未完成时不能卸载旧空间；切换协调器会保留旧组织供重试。
  // 读取预览不是写入事务，允许用户在打开动画/解码期间返回；卸载代次会丢弃迟到结果。
  // 保存与空间切换仍等待原范围任务，避免将旧空间写入带到新空间。
  if (saving.value || (loading.value && to.path === '/spaces')) return false
  if (tagWritePromise) await tagWritePromise
  if (colorWritePromise) await colorWritePromise
  if (noteDirty.value) await flushImageNote(false)
  await detailWriteChain
  // 自动保存失败时不能静默离页；用户明确放弃后才允许继续导航。
  if (isExisting.value && !isEditing.value && noteDirty.value) {
    try {
      await ElMessageBox.confirm(t('editor.discardChangesText'), t('editor.discardChangesTitle'), {
        confirmButtonText: t('editor.discardChangesConfirm'),
        cancelButtonText: t('common.cancel'),
        type: 'warning',
        customClass: 'editor-glass-dialog',
      })
    } catch { return false }
  }
  if (to.path === '/spaces') {
    if (!isExisting.value && imageReady.value) return false
    if (isExisting.value && isEditing.value && hasUnsavedChanges.value) {
      await save()
      return !isEditing.value || !hasUnsavedChanges.value
    }
  }
  if (!isExisting.value || !isEditing.value || !hasUnsavedChanges.value) return true
  try {
    await ElMessageBox.confirm(t('editor.discardChangesText'), t('editor.discardChangesTitle'), {
      confirmButtonText: t('editor.discardChangesConfirm'),
      cancelButtonText: t('common.cancel'),
      type: 'warning',
      customClass: 'editor-glass-dialog',
    })
    return true
  } catch { return false }
})

onBeforeUnmount(() => {
  // 先交出真实渲染像素，再释放原画布；退出动画不依赖已经卸载的编辑组件。
  detailImageLongPress.cancel()
  // 卸载时不触发回弹动画，直接清理翻页轨道、定时器与预览引用。
  detailSwipeGesture = null
  if (detailTurnTimer !== undefined) { clearTimeout(detailTurnTimer); detailTurnTimer = undefined }
  if (detailHandoffFrame) { cancelAnimationFrame(detailHandoffFrame); detailHandoffFrame = 0 }
  detailViewportObserver?.disconnect()
  detailViewportObserver = null
  detailPagerExpanded.value = false
  detailPagerDragging.value = false
  detailPagerTurning.value = false
  detailPagerHandoff.value = false
  detailPreviews.value = {}
  if (swipeClickTimer !== undefined) { clearTimeout(swipeClickTimer); swipeClickTimer = undefined }
  window.removeEventListener('keydown', onDetailKeydown)
  detailImageMenuOpen.value = false
  captureDetailImage(previewCanvas.value)
  resetZoomViewer()
  exitWatermarkMode()
  stopAnchorEditorViewportTracking()
  clearAnchorEditorScrollRestore()
  decodeVersion += 1
  detailNeighborVersion += 1
  clearDetailNeighborSchedule()
  tagSearchVersion += 1
  if (tagSearchTimer !== undefined) window.clearTimeout(tagSearchTimer)
  if (noteSaveTimer !== undefined) window.clearTimeout(noteSaveTimer)
  if (frameRequest) cancelAnimationFrame(frameRequest)
  resizeObserver?.disconnect()
  loadedImageBlob.value = null
  loadedImageKey.value = ''
  releaseCanvas(sourceCanvas.value)
  if (previewCanvas.value) { previewCanvas.value.width = 0; previewCanvas.value.height = 0 }
  void syncNativeDetailLayout(false)
})
</script>

<template>
  <div class="workspace-page editor-page" :class="{ 'is-editing': isEditing, 'is-detail': isExisting && !isEditing, 'is-pager-dragging': detailPagerDragging, 'is-pager-turning': detailPagerTurning }" :style="[anchorDisplayStyle, detailAmbientStyle]">
    <ContentZoom><main id="main-content" class="editor-main">
      <header class="image-detail-header">
        <el-tooltip :content="t('common.back')" placement="bottom-start" effect="dark" popper-class="image-detail-tooltip" :show-after="260">
          <RouterLink class="detail-back" :to="detailBackTarget" :aria-label="t('common.back')" @click="onDetailBackClick"><el-icon aria-hidden="true"><ArrowLeft /></el-icon></RouterLink>
        </el-tooltip>
        <h1 class="sr-only">{{ isEditing ? t('editor.editTitle') : t('editor.detailTitle') }}</h1>
        <el-button class="detail-more" circle :title="t('editor.metadataPanelTitle')" :aria-label="t('editor.metadataPanelTitle')" :aria-expanded="toolPanel === 'properties' ? 'true' : 'false'" @click="openProperties"><el-icon aria-hidden="true"><MoreFilled /></el-icon></el-button>
      </header>

      <section v-if="!isExisting && !imageReady" class="upload-welcome">
        <el-upload class="upload-dropzone" action="#" :auto-upload="false" :show-file-list="false" accept="image/*,.heic,.heif" :aria-label="t('editor.fileLabel')" :on-change="selectUploadedFile">
          <el-icon class="upload-icon" aria-hidden="true"><UploadFilled /></el-icon><strong>{{ t('editor.chooseImage') }}</strong><span>{{ t('editor.chooseHint') }}</span>
        </el-upload>
        <p v-if="loading" class="loading-inline" role="status"><span class="loading-dot"></span>{{ t('common.loading') }}</p>
      </section>

      <div v-else-if="imageReady || detailPagerHandoff" class="editor-workspace">
        <section class="editor-canvas-column" :aria-label="t('editor.previewLabel')">
          <!-- r48 图片翻页轨道：拖动/过渡/交接时挂载相邻图片预览；静止时只渲染当前画布。 -->
          <div ref="detailStageViewport" class="detail-stage-pager">
            <div class="detail-stage-track" :class="{ 'is-dragging': detailPagerDragging, 'is-instant': !detailPagerAnimate }" :style="detailTrackStyle">
              <!-- 不用 v-for 包住实时画布：避免画布/舞台等模板 ref 被 Vue 视为 v-for 数组引用。 -->
              <div v-if="detailPagerPrev" class="detail-stage-page" inert aria-hidden="true">
                <div class="detail-stage-preview" aria-hidden="true">
                  <template v-if="detailPreviewViews[detailPagerPrev]">
                    <img class="detail-stage-preview-backdrop" :src="detailPreviews[detailPagerPrev]?.url" alt="" aria-hidden="true" draggable="false" />
                    <div class="detail-preview-frame" :style="detailPreviewViews[detailPagerPrev]?.frameStyle">
                      <img class="detail-stage-preview-image" :src="detailPreviews[detailPagerPrev]?.url" alt="" decoding="async" draggable="false" />
                      <span v-for="anchor in detailPreviewViews[detailPagerPrev]?.anchors ?? []" :key="anchor.id" class="image-anchor is-preview" :style="{ left: anchor.left, top: anchor.top, '--anchor-label-max-width': anchor.labelMaxWidth, '--anchor-label-scale': anchor.labelScale }">
                        <span class="image-anchor-body"><ImageAnchorMarker /><span class="image-anchor-title">{{ anchor.title }}</span><span v-if="anchor.description" class="image-anchor-description">{{ anchor.description }}</span></span>
                      </span>
                    </div>
                  </template>
                  <span v-else class="detail-stage-preview-placeholder" aria-hidden="true" />
                </div>
              </div>
              <div class="detail-stage-page is-current">
                  <div
                    ref="stageBox"
                    class="canvas-stage"
                    :data-content-zoom-ignore="cropMode || anchorMode || watermarkMode || (isExisting && !isEditing) ? 'true' : undefined"
                    :class="{ 'anchor-active': anchorMode, 'crop-active': cropMode, 'watermark-active': watermarkMode, 'preview-ready': isExisting && !isEditing }"
                    @click="onStageClick"
                    @touchstart="beginPreviewPinch"
                    @touchmove="movePreviewPinch"
                    @touchend="endPreviewPinch"
                    @touchcancel="endPreviewPinch"
                  >
            <canvas v-if="!isEditing" ref="backdropCanvas" class="canvas-backdrop" aria-hidden="true"></canvas>
            <div v-if="imageReady" class="editor-canvas-wrap" :class="{ 'watermark-mode': watermarkMode }" :style="{ width: `${displayDimensions.width}px`, height: `${displayDimensions.height}px` }">
              <canvas
                ref="previewCanvas"
                class="editor-canvas"
                :role="isExisting && !isEditing ? 'button' : 'img'"
                :tabindex="0"
                :aria-label="anchorMode ? t('editor.anchorModeOn') : isExisting && !isEditing ? t('editor.anchorAtImage') : t('editor.previewLabel')"
                @keydown.enter.prevent="addAnchorAtCenter"
                @keydown.space.prevent="addAnchorAtCenter"
                @pointerdown="beginCropSelection"
                @pointermove="moveCropSelection"
                @pointerup="endCropSelection"
                @pointercancel="endCropSelection"
                @contextmenu.prevent="openDetailImageMenu"
              ></canvas>
              <div v-if="cropMode && cropSelection" class="crop-selection" :style="cropDragStyle" aria-hidden="true"></div>
              <!--
                锚点由固定的“黄色圆点 + 短横线”落点和标题/描述组成。
                落点以原图坐标为中心，文本只向上下排列，不能改变圆点与短横线的位置。
              -->
              <span
                v-for="anchor in visibleAnchors"
                :key="anchor.id"
                :class="['image-anchor', { 'is-moving': movingAnchor?.anchorId === anchor.id, 'is-selected': anchorEditorOpen && anchorDraft?.id === anchor.id }]"
                :style="{ left: anchor.left, top: anchor.top, '--anchor-label-max-width': anchor.labelMaxWidth, '--anchor-label-scale': anchor.labelScale }"
              >
                <span
                  class="image-anchor-body"
                  role="button"
                  tabindex="0"
                  :aria-label="t('editor.anchorLabel', { number: anchor.index + 1, note: anchor.title })"
                  :aria-description="t('editor.anchorMoveHelp')"
                  @pointerdown.stop="beginAnchorMove($event, anchor)"
                  @pointermove.stop="updateAnchorMove($event)"
                  @pointerup.stop="finishAnchorMove($event)"
                  @pointercancel.stop="cancelAnchorMove($event)"
                  @keydown.enter.prevent="handleAnchorClick(anchor)"
                  @keydown.space.prevent="handleAnchorClick(anchor)"
                  @keydown.left.prevent="moveAnchorByKeyboard(anchor, $event)"
                  @keydown.right.prevent="moveAnchorByKeyboard(anchor, $event)"
                  @keydown.up.prevent="moveAnchorByKeyboard(anchor, $event)"
                  @keydown.down.prevent="moveAnchorByKeyboard(anchor, $event)"
                  @click.stop="handleAnchorClick(anchor)"
                >
                  <ImageAnchorMarker interactive />
                  <span class="image-anchor-title">{{ anchor.title }}</span>
                  <span v-if="anchor.description" class="image-anchor-description">{{ anchor.description }}</span>
                </span>
                <!-- 缩放手柄放在文字块外层，避免在按钮语义内嵌套滑块。 -->
                <span
                  v-if="anchorEditorOpen && anchorDraft?.id === anchor.id"
                  class="image-anchor-resize"
                  role="slider"
                  tabindex="0"
                  :aria-label="t('editor.anchorTextSize')"
                  :aria-valuenow="Math.round(anchor.labelScale * 100)"
                  aria-valuemin="75"
                  aria-valuemax="200"
                  @pointerdown.stop.prevent="beginAnchorLabelResize($event, anchor)"
                  @pointermove.stop="updateAnchorLabelResize($event)"
                  @pointerup.stop="finishAnchorLabelResize($event)"
                  @pointercancel.stop="cancelAnchorLabelResize($event)"
                  @click.stop.prevent
                  @keydown.left.stop.prevent="resizeAnchorLabelByKeyboard(anchor, -1)"
                  @keydown.down.stop.prevent="resizeAnchorLabelByKeyboard(anchor, -1)"
                  @keydown.right.stop.prevent="resizeAnchorLabelByKeyboard(anchor, 1)"
                  @keydown.up.stop.prevent="resizeAnchorLabelByKeyboard(anchor, 1)"
                ></span>
              </span>
              <!-- 编辑中的新增锚点即时显示落点；输入标题后下划线随文字宽度同步变化。 -->
              <span
                v-if="draftAnchorView"
                class="image-anchor is-draft"
                :class="{ 'is-empty': !draftAnchorView.title.trim() }"
                :style="{
                  left: draftAnchorView.left,
                  top: draftAnchorView.top,
                  '--anchor-label-max-width': draftAnchorView.labelMaxWidth,
                  '--anchor-label-scale': draftAnchorView.labelScale,
                }"
                aria-hidden="true"
              >
                <ImageAnchorMarker />
                <span v-if="draftAnchorView.title" class="image-anchor-title">{{ draftAnchorView.title }}</span>
                <span v-else class="image-anchor-draft-rule"></span>
                <span v-if="draftAnchorView.description" class="image-anchor-description">{{ draftAnchorView.description }}</span>
              </span>
              <!-- 水印只是导出前的临时预览，不写入文档，也不参与锚点点击。 -->
              <span
                v-if="watermarkMode && watermarkDraft"
                class="image-watermark"
                :style="watermarkOverlayStyle"
                role="img"
                :aria-label="t('editor.watermarkTitle')"
                @click.stop
                @pointerdown.stop.prevent="beginWatermarkMove"
                @pointermove.stop.prevent="moveWatermark"
                @pointerup.stop="endWatermarkMove"
                @pointercancel.stop="endWatermarkMove"
              >{{ t('common.brand') }}</span>
            </div>
            <div v-else class="loading-inline" role="status"><span class="loading-dot"></span>{{ t('common.loading') }}</div>
                  </div>
                  <!-- 路由已切到目标图、但新画布还没绘制完成时，用预取的目标图预览盖住舞台，滑入画面不会中断。 -->
                  <div v-if="detailPagerHandoff && detailPreviewViews[itemId] && !imageReady" class="detail-stage-preview is-handoff" aria-hidden="true">
                    <img class="detail-stage-preview-backdrop" :src="detailPreviews[itemId]?.url" alt="" aria-hidden="true" draggable="false" />
                    <div class="detail-preview-frame" :style="detailPreviewViews[itemId]?.frameStyle">
                      <img class="detail-stage-preview-image" :src="detailPreviews[itemId]?.url" alt="" decoding="async" draggable="false" />
                      <span v-for="anchor in detailPreviewViews[itemId]?.anchors ?? []" :key="anchor.id" class="image-anchor is-preview" :style="{ left: anchor.left, top: anchor.top, '--anchor-label-max-width': anchor.labelMaxWidth, '--anchor-label-scale': anchor.labelScale }">
                        <span class="image-anchor-body"><ImageAnchorMarker /><span class="image-anchor-title">{{ anchor.title }}</span><span v-if="anchor.description" class="image-anchor-description">{{ anchor.description }}</span></span>
                      </span>
                    </div>
                  </div>
              </div>
              <div v-if="detailPagerNext" class="detail-stage-page" inert aria-hidden="true">
                <div class="detail-stage-preview" aria-hidden="true">
                  <template v-if="detailPreviewViews[detailPagerNext]">
                    <img class="detail-stage-preview-backdrop" :src="detailPreviews[detailPagerNext]?.url" alt="" aria-hidden="true" draggable="false" />
                    <div class="detail-preview-frame" :style="detailPreviewViews[detailPagerNext]?.frameStyle">
                      <img class="detail-stage-preview-image" :src="detailPreviews[detailPagerNext]?.url" alt="" decoding="async" draggable="false" />
                      <span v-for="anchor in detailPreviewViews[detailPagerNext]?.anchors ?? []" :key="anchor.id" class="image-anchor is-preview" :style="{ left: anchor.left, top: anchor.top, '--anchor-label-max-width': anchor.labelMaxWidth, '--anchor-label-scale': anchor.labelScale }">
                        <span class="image-anchor-body"><ImageAnchorMarker /><span class="image-anchor-title">{{ anchor.title }}</span><span v-if="anchor.description" class="image-anchor-description">{{ anchor.description }}</span></span>
                      </span>
                    </div>
                  </template>
                  <span v-else class="detail-stage-preview-placeholder" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
          <!-- r52 说明区与图片轨道共用位移：当前页可编辑，相邻页以同版式静态跟随，避免拖到目标后才闪现。 -->
          <div v-if="isExisting && !isEditing" class="detail-caption-viewport">
            <div class="detail-caption-track" :class="{ 'is-dragging': detailPagerDragging, 'is-instant': !detailPagerAnimate }" :style="detailTrackStyle">
              <section v-if="detailPagerPrev" class="detail-caption-page is-preview" inert aria-hidden="true">
                <div v-if="detailPreviews[detailPagerPrev]" class="detail-caption">
                  <div v-if="(detailCaptionPreviews[detailPagerPrev]?.noteLines ?? []).length" class="detail-note-readonly">
                    <span v-for="(line, index) in detailCaptionPreviews[detailPagerPrev]?.noteLines ?? []" :key="index">{{ line }}</span>
                  </div>
                  <div v-else class="detail-note-readonly is-placeholder">{{ t('editor.notePlaceholder') }}</div>
                  <div class="detail-tag-row" :class="{ 'has-note': (detailCaptionPreviews[detailPagerPrev]?.noteLines ?? []).length > 0 }">
                    <span v-for="name in detailCaptionPreviews[detailPagerPrev]?.tags ?? []" :key="name" class="detail-tag-pill is-static">{{ name }}</span>
                    <span class="detail-tag-more is-static"><el-icon aria-hidden="true"><Plus /></el-icon><span>{{ t('editor.tagMore') }}</span></span>
                  </div>
                </div>
              </section>
              <section v-if="detailCaptionRecord" class="detail-caption-page is-current">
                  <div class="detail-caption" :aria-label="t('editor.detailCaption')">
                    <div class="detail-note-editor" :class="{ 'is-editing': noteEditing }" :aria-busy="noteSaving">
                      <el-input
                        v-if="noteEditing"
                        ref="noteInput"
                        :model-value="noteDraft"
                        type="textarea"
                        :autosize="{ minRows: 1, maxRows: 8 }"
                        maxlength="500"
                        resize="none"
                        :aria-label="t('editor.imageNote')"
                        :placeholder="t('editor.notePlaceholder')"
                        @update:model-value="handleImageNoteInput"
                        @blur="flushImageNote()"
                      />
                      <button v-else type="button" class="detail-note-trigger" :aria-label="t('editor.noteEditLabel')" @click="startImageNoteEditing">
                        <span v-if="detailCurrentNoteLines.length" class="detail-note-lines">
                          <span v-for="(line, index) in detailCurrentNoteLines" :key="index">{{ line }}</span>
                        </span>
                        <span v-else class="is-placeholder">{{ t('editor.notePlaceholder') }}</span>
                      </button>
                    </div>
                    <div class="detail-tag-row" :class="{ 'has-note': detailCurrentNoteLines.length > 0 }" role="group" :aria-label="t('editor.tags')">
                      <button
                        v-for="name in detailCurrentTags"
                        :key="name"
                        type="button"
                        class="detail-tag-pill"
                        :class="{ 'is-pressing': pressedDetailTag === name }"
                        :disabled="tagSaving"
                        :aria-label="t('editor.tagDeleteHint', { name })"
                        @pointerdown="beginDetailTagPress($event, name)"
                        @pointermove="moveDetailTagPress"
                        @pointerup="endDetailTagPress"
                        @pointerleave="endDetailTagPress"
                        @pointercancel="endDetailTagPress"
                        @contextmenu.prevent="removeDetailTag(name)"
                        @keydown.delete.prevent="removeDetailTag(name)"
                        @keydown.backspace.prevent="removeDetailTag(name)"
                      >{{ name }}</button>
                      <button type="button" class="detail-tag-more" aria-controls="detail-tag-picker" :aria-expanded="tagPickerOpen" @click="toggleTagPicker">
                        <el-icon aria-hidden="true"><Plus /></el-icon>
                        <span>{{ t('editor.tagMore') }}</span>
                      </button>
                    </div>
                  </div>
              </section>
              <section v-if="detailPagerNext" class="detail-caption-page is-preview" inert aria-hidden="true">
                <div v-if="detailPreviews[detailPagerNext]" class="detail-caption">
                  <div v-if="(detailCaptionPreviews[detailPagerNext]?.noteLines ?? []).length" class="detail-note-readonly">
                    <span v-for="(line, index) in detailCaptionPreviews[detailPagerNext]?.noteLines ?? []" :key="index">{{ line }}</span>
                  </div>
                  <div v-else class="detail-note-readonly is-placeholder">{{ t('editor.notePlaceholder') }}</div>
                  <div class="detail-tag-row" :class="{ 'has-note': (detailCaptionPreviews[detailPagerNext]?.noteLines ?? []).length > 0 }">
                    <span v-for="name in detailCaptionPreviews[detailPagerNext]?.tags ?? []" :key="name" class="detail-tag-pill is-static">{{ name }}</span>
                    <span class="detail-tag-more is-static"><el-icon aria-hidden="true"><Plus /></el-icon><span>{{ t('editor.tagMore') }}</span></span>
                  </div>
                </div>
              </section>
            </div>
          </div>
          <div v-if="cropMode" class="crop-action-row"><span>{{ t('editor.cropHint') }}</span><el-button class="compact-button" @click="cancelCrop">{{ t('common.cancel') }}</el-button><el-button class="primary-button compact-button" type="primary" :disabled="!cropSelection" @click="applyCrop">{{ t('editor.cropApply') }}</el-button></div>
          <p v-else-if="watermarkMode" class="stage-hint">{{ watermarkDraft ? t('editor.watermarkAdjustHint') : t('editor.watermarkPlaceHint') }}</p>
          <p v-else-if="anchorMode" class="stage-hint">{{ t('editor.anchorModeOn') }}</p>
          <p v-else-if="isEditing && documentData.anchors.length" class="stage-hint">{{ t('editor.anchorMoveHelp') }}</p>
          <p v-if="downsampled" class="stage-note">{{ t('editor.largeImage') }}</p>
        </section>


      </div>

      <div v-if="error && !imageReady" class="editor-load-error" role="alert"><p>{{ error }}</p><RouterLink class="secondary-button" to="/inspirations">{{ t('common.back') }}</RouterLink></div>
    </main></ContentZoom>
    <Teleport to="body">
      <Transition name="detail-image-actions">
        <!--
          长按在按住期间就打开操作层；松手时浏览器补发的兼容 click 会落到刚出现的遮罩上，
          若用 click 关闭会让菜单瞬间消失。改用 pointerdown 后，这一次松手不触发关闭，
          下一次真实按下遮罩或点击桌面鼠标仍能正常关闭。
        -->
        <div v-if="detailImageMenuOpen" class="detail-image-actions-layer" data-native-overlay @pointerdown.self="closeDetailImageMenu">
          <section ref="detailImageMenuSheet" class="detail-image-actions-sheet" role="dialog" aria-modal="true" :aria-label="t('contextMenu.imageActions')" tabindex="-1" @keydown.esc.prevent="closeDetailImageMenu">
            <span class="detail-image-actions-handle" aria-hidden="true"></span>
            <div class="detail-image-actions-heading">
              <h2>{{ t('contextMenu.imageActions') }}</h2>
              <button type="button" class="detail-image-actions-close" data-native-overlay-close :aria-label="t('common.close')" @click="closeDetailImageMenu"><el-icon aria-hidden="true"><Close /></el-icon></button>
            </div>
            <div class="detail-image-actions-grid">
              <button type="button" :disabled="exportingImage" @click="saveDetailImage"><el-icon aria-hidden="true"><Download /></el-icon><span>{{ t('contextMenu.saveImage') }}</span></button>
              <button type="button" class="is-danger" :disabled="deletingDetailImage" @click="deleteDetailImage"><el-icon aria-hidden="true"><Delete /></el-icon><span>{{ t('contextMenu.deleteImage') }}</span></button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
    <div v-if="imageReady && (!isExisting || isEditing)" class="image-edit-dock" :class="{ 'is-editing': isEditing }" role="region" :aria-label="t('editor.tools')">
      <div class="image-dock-tools" role="toolbar" :aria-label="t('editor.tools')">
        <button type="button" :class="{ active: anchorMode || toolPanel === 'anchors' }" @click="openTool('anchors', $event)"><el-icon aria-hidden="true"><Aim /></el-icon><span>{{ t('editor.toolbarAnchors') }}</span></button>
        <button type="button" :disabled="saving || cropMode" :class="{ active: toolPanel === 'adjust' }" @click="openTool('adjust', $event)"><el-icon aria-hidden="true"><Operation /></el-icon><span>{{ t('editor.adjust') }}</span></button>
        <button type="button" :disabled="saving" :class="{ active: toolPanel === 'note' }" @click="openTool('note', $event)"><el-icon aria-hidden="true"><Document /></el-icon><span>{{ t('editor.imageNote') }}</span></button>
      </div>
      <div v-if="isEditing" class="image-dock-save">
        <el-tooltip :content="t('editor.undo')" placement="top" effect="dark" popper-class="image-detail-tooltip" :show-after="260">
          <el-button circle :disabled="!canUndo || saving" :aria-label="t('editor.undo')" @click="undo"><el-icon aria-hidden="true"><RefreshLeft /></el-icon></el-button>
        </el-tooltip>
        <el-tooltip :content="t('editor.redo')" placement="top" effect="dark" popper-class="image-detail-tooltip" :show-after="260">
          <el-button circle :disabled="!canRedo || saving" :aria-label="t('editor.redo')" @click="redo"><el-icon aria-hidden="true"><RefreshRight /></el-icon></el-button>
        </el-tooltip>
        <el-button type="primary" :disabled="saving || loading || cropMode || anchorEditorOpen || !!transformDialog" :loading="saving" @click="save"><el-icon aria-hidden="true"><Check /></el-icon>{{ isExisting ? t('editor.saveEdit') : t('editor.saveNew') }}</el-button>
      </div>
      <p v-if="error" class="image-dock-status form-error" role="alert">{{ error }}</p>
      <p v-else-if="busyPhase" class="image-dock-status" role="status">{{ busyPhase }}</p>
      <p v-else-if="status" class="image-dock-status success-message" role="status">{{ status }}</p>
    </div>
    <EditorToolSurface v-if="toolPanel && toolAnchor" :panel="toolPanel" :title="toolTitle" :anchor="toolAnchor" :ambient="detailAmbientStyle['--detail-ambient']" @close="closeToolPanel">
        <div class="image-tool-panel">
          <div v-if="toolPanel === 'properties' && isExisting && !isEditing" class="detail-tool-actions">
            <el-button @click="openFullscreenFromToolbar"><el-icon aria-hidden="true"><FullScreen /></el-icon>{{ t('editor.fullscreenImage') }}</el-button>
            <el-button type="primary" @click="startFullEditing"><el-icon aria-hidden="true"><Operation /></el-icon>{{ t('editor.editImage') }}</el-button>
          </div>
          <!-- 导出入口只在详情态提供，导出当前旋转、裁切和色彩调整后的结果。 -->
          <section v-if="toolPanel === 'properties' && isExisting && !isEditing" class="control-section export-section" :aria-label="t('editor.exportSection')">
            <div class="section-title-row"><h2>{{ t('editor.exportSection') }}</h2><span v-if="exportingImage" class="profile-saving" role="status">{{ t('editor.exportingImage') }}</span></div>
            <div class="export-actions">
              <el-button class="export-button" :disabled="exportingImage || !sourceCanvas" @click="exportEditedImage(false)">
                <el-icon aria-hidden="true"><Download /></el-icon>{{ t('editor.exportImage') }}
              </el-button>
              <el-button class="export-button" type="primary" :disabled="exportingImage || !sourceCanvas" @click="startWatermarkMode">
                <el-icon aria-hidden="true"><MagicStick /></el-icon>{{ t('editor.watermarkAdd') }}
              </el-button>
            </div>
          </section>
          <el-input v-if="toolPanel === 'note'" :model-value="noteText" type="textarea" :rows="3" maxlength="500" show-word-limit :aria-label="t('editor.imageNote')" :placeholder="t('editor.imageNotePlaceholder')" @update:model-value="updateImageNote" />
          <dl v-if="toolPanel === 'properties' && sourceCanvas" class="image-metadata-list basic-image-properties">
            <div><dt>{{ t('editor.metadataWidth') }}</dt><dd>{{ new Intl.NumberFormat(locale).format(sourceCanvas.width) }}</dd></div>
            <div><dt>{{ t('editor.metadataHeight') }}</dt><dd>{{ new Intl.NumberFormat(locale).format(sourceCanvas.height) }}</dd></div>
          </dl>
          <section v-if="toolPanel === 'properties'" class="control-section color-profile-section" :aria-label="t('editor.colorProfile')">
            <div class="section-title-row"><h2>{{ t('editor.colorProfile') }}</h2><span v-if="colorAnalysisSaving" class="profile-saving" role="status">{{ t('editor.colorAnalysisSaving') }}</span></div>
            <template v-if="colorAnalysis">
              <ColorPaletteRing
                :palette="colorAnalysis.palette"
                :other-percentage="colorAnalysis.other_percentage"
                :other-label="t('editor.otherColors')"
                :hint-label="t('editor.colorRingHint')"
                :label="t('editor.paletteSummary')"
                :locale="locale"
              />
              <dl class="color-metrics">
                <div><dt>{{ t('editor.averageBrightness') }}</dt><dd>{{ displayPercent(colorAnalysis.average_brightness) }}</dd></div>
                <div><dt>{{ t('editor.averageSaturation') }}</dt><dd>{{ displayPercent(colorAnalysis.average_saturation) }}</dd></div>
              </dl>
              <p v-if="colorAnalysisError" class="profile-error" role="alert">{{ colorAnalysisError }}</p>
            </template>
            <p v-else-if="colorAnalysisError" class="profile-error" role="alert">{{ colorAnalysisError }}</p>
            <p v-else class="profile-saving" role="status">{{ t('editor.colorAnalysisPending') }}</p>
            <div v-if="colorAnalysisError" class="profile-retry-row">
              <el-button text :disabled="colorAnalysisSaving || saving" @click="retryColorAnalysis">{{ t('editor.colorAnalysisRetry') }}</el-button>
            </div>
          </section>

          <section v-if="toolPanel === 'properties' && hasImageMetadata" class="control-section image-metadata-section" :aria-label="t('editor.metadataPanelTitle')">
            <div class="section-title-row"><h2>{{ t('editor.metadataPanelTitle') }}</h2></div>
            <div class="metadata-scroll" tabindex="0" :aria-label="t('editor.metadataPanelTitle')">
            <div v-for="group in imageMetadataSections" :key="group.title" class="metadata-group">
              <h3>{{ group.title }}</h3>
              <dl class="image-metadata-list">
                <div v-for="row in group.rows" :key="row.key"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
              </dl>
            </div>
            <a v-if="imageGpsMapUrl" class="metadata-map-link" :href="imageGpsMapUrl" target="_blank" rel="noopener noreferrer">{{ t('editor.metadataOpenMap') }}</a>
            <details v-if="imageMetadataExtraEntries.length" class="metadata-extra">
              <summary>{{ t('editor.metadataExtra') }} ({{ imageMetadataExtraEntries.length }})</summary>
              <dl class="image-metadata-list">
                <div v-for="entry in imageMetadataExtraEntries" :key="entry.key"><dt>{{ entry.key }}</dt><dd><details v-if="entry.complex"><summary>{{ t('editor.metadataRawValue') }}</summary><pre>{{ entry.value }}</pre></details><template v-else>{{ entry.value }}</template></dd></div>
              </dl>
            </details>
            </div>
          </section>

          <p v-if="toolPanel === 'anchors' && !isEditing && !documentData.anchors.length" class="notes-empty">{{ t('editor.anchorEmpty') }}</p>
          <section v-if="toolPanel === 'anchors'" class="control-section anchor-size-section">
            <div class="section-title-row"><h2>{{ t('editor.anchorDisplaySize') }}</h2><output class="anchor-size-value">{{ anchorDisplayStore.size }}%</output></div>
            <el-slider :model-value="anchorDisplayStore.size" :min="70" :max="150" :step="5" :show-tooltip="false" :aria-label="t('editor.anchorDisplaySize')" @input="anchorDisplayStore.setSize(Number($event))" />

          </section>

          <template v-if="isEditing && (toolPanel === 'adjust' || toolPanel === 'anchors')">
            <section v-if="toolPanel === 'adjust'" class="control-section transform-section">
              <div class="section-title-row"><h2>{{ t('editor.editTitle') }}</h2></div>
              <div class="transform-buttons">
                <el-button class="tool-button" :disabled="cropMode" @click="prepareTransform('rotate')"><el-icon aria-hidden="true"><RefreshRight /></el-icon>{{ t('editor.rotate') }}</el-button>
                <el-button class="tool-button" :disabled="cropMode" @click="prepareTransform('crop')"><el-icon aria-hidden="true"><Crop /></el-icon>{{ t('editor.crop') }}</el-button>
                <el-button class="tool-button" :disabled="cropMode" @click="prepareTransform('reset')"><el-icon aria-hidden="true"><FullScreen /></el-icon>{{ t('editor.resetCrop') }}</el-button>
              </div>
            </section>

            <section v-if="toolPanel === 'adjust'" class="control-section color-section">
              <div class="section-title-row"><h2>{{ t('editor.rgb') }}</h2></div>
              <label class="color-slider red-slider"><span>{{ t('editor.red') }}</span><el-slider :model-value="documentData.rgb.red" :min="-100" :max="100" :show-tooltip="false" :aria-label="t('editor.red')" @input="updateRgb('red', String($event))" @change="finishRgbChange" /><output>{{ documentData.rgb.red }}</output></label>
              <label class="color-slider green-slider"><span>{{ t('editor.green') }}</span><el-slider :model-value="documentData.rgb.green" :min="-100" :max="100" :show-tooltip="false" :aria-label="t('editor.green')" @input="updateRgb('green', String($event))" @change="finishRgbChange" /><output>{{ documentData.rgb.green }}</output></label>
              <label class="color-slider blue-slider"><span>{{ t('editor.blue') }}</span><el-slider :model-value="documentData.rgb.blue" :min="-100" :max="100" :show-tooltip="false" :aria-label="t('editor.blue')" @input="updateRgb('blue', String($event))" @change="finishRgbChange" /><output>{{ documentData.rgb.blue }}</output></label>
            </section>

            <section v-if="toolPanel === 'anchors' && documentData.anchors.length" class="control-section notes-section">
              <div class="section-title-row"><div><h2>{{ t('editor.anchors') }}</h2><span class="notes-count">{{ documentData.anchors.length }}</span></div></div>

              <p v-if="!documentData.anchors.length" class="notes-empty">{{ t('editor.anchorEmpty') }}</p>
              <div v-else class="note-list">
                <div v-for="(anchor, index) in documentData.anchors" :key="anchor.id" class="note-list-item-row">
                  <el-button class="note-list-item" @click="editAnchor(anchor)"><span class="note-index">{{ index + 1 }}</span><span :title="anchor.note">{{ anchorNoteTitle(anchor.note) }}</span><el-icon class="note-arrow" aria-hidden="true"><ArrowRight /></el-icon></el-button>
                  <el-tooltip :content="t('editor.anchorDeleteLabel', { number: index + 1 })" placement="top" effect="dark" popper-class="image-detail-tooltip" :show-after="260">
                    <el-button class="note-delete-button" text :aria-label="t('editor.anchorDeleteLabel', { number: index + 1 })" @click="deleteAnchorById(anchor.id)"><el-icon aria-hidden="true"><Close /></el-icon></el-button>
                  </el-tooltip>
                </div>
              </div>
            </section>
          </template>

          <section v-else-if="toolPanel === 'anchors' && documentData.anchors.length" class="control-section detail-notes-section">
            <div class="section-title-row"><div><h2>{{ t('editor.anchors') }}</h2><span class="notes-count">{{ documentData.anchors.length }}</span></div></div>
            <ul class="detail-note-list"><li v-for="(anchor, index) in documentData.anchors" :key="anchor.id"><span class="note-index">{{ index + 1 }}</span><span :title="anchor.note">{{ anchorNoteTitle(anchor.note) }}</span></li></ul>
          </section>
          <p v-if="status && !isEditing" class="success-message" role="status">{{ status }}</p>
        </div>
    </EditorToolSurface>

    <!-- 水印模式下固定底部操作条：先点图片定位，再拖动或滑杆调整大小后导出。 -->
    <div v-if="watermarkMode" class="watermark-dock" role="region" :aria-label="t('editor.watermarkTitle')">
      <div class="watermark-dock-copy">
        <strong>{{ t('editor.watermarkTitle') }}</strong>
        <span>{{ watermarkDraft ? t('editor.watermarkAdjustHint') : t('editor.watermarkPlaceHint') }}</span>
      </div>
      <label v-if="watermarkDraft" class="watermark-size-control">
        <span>{{ t('editor.watermarkSize') }}</span>
        <el-slider
          :model-value="Math.round(watermarkDraft.scale * 100)"
          :min="MIN_WATERMARK_SCALE * 100"
          :max="MAX_WATERMARK_SCALE * 100"
          :step="5"
          :show-tooltip="false"
          :aria-label="t('editor.watermarkSize')"
          @input="updateWatermarkScale(Number($event) / 100)"
        />
        <output>{{ Math.round(watermarkDraft.scale * 100) }}%</output>
      </label>
      <div class="watermark-dock-actions">
        <el-button native-type="button" :disabled="exportingImage" @click="exitWatermarkMode">{{ t('common.cancel') }}</el-button>
        <el-button type="primary" native-type="button" :disabled="!watermarkDraft || exportingImage" :loading="exportingImage" @click="exportEditedImage(true)">{{ t('editor.watermarkExport') }}</el-button>
      </div>
    </div>

    <el-dialog :model-value="!!transformDialog" class="editor-glass-dialog" :title="t('editor.transformTitle')" width="min(500px, calc(100vw - 32px))" @close="transformDialog = null">
      <p>{{ t('editor.transformText') }}</p>
      <template #footer>
        <div class="dialog-actions">
          <el-button text @click="transformDialog = null">{{ t('common.cancel') }}</el-button>
          <el-button @click="performTransform(transformDialog!, false)">{{ t('editor.keepAnchors') }}</el-button>
          <el-button type="primary" @click="performTransform(transformDialog!, true)">{{ t('editor.clearAnchors') }}</el-button>
        </div>
      </template>
    </el-dialog>

    <Teleport to="body">
      <div
        v-if="anchorEditorOpen && anchorDraft"
        class="anchor-editor-dismiss-layer"
        aria-hidden="true"
        @pointerdown.stop
        @pointerup.stop
        @click.stop.prevent="closeAnchorEditor"
      ></div>
      <Transition name="anchor-editor">
        <section
          v-if="anchorEditorOpen && anchorDraft"
          class="anchor-inline-editor"
          role="dialog"
          :aria-label="anchorDraft.id ? t('editor.anchorEdit') : t('editor.anchorMode')"
          @keydown.esc.prevent="closeAnchorEditor"
        >
          <!-- 多行输入：第一行生成带下划线的标题，回车后的内容作为更小的详细描述。 -->
          <el-input
            ref="anchorEditorInput"
            v-model="anchorDraft.note"
            class="anchor-editor-input"
            type="textarea"
            :autosize="{ minRows: 1, maxRows: 3 }"
            maxlength="500"
            resize="none"
            :placeholder="t('editor.anchorPlaceholder')"
            :aria-label="t('editor.anchorPlaceholder')"
            enterkeyhint="enter"
            @keydown.ctrl.enter.prevent="saveAnchor"
            @keydown.meta.enter.prevent="saveAnchor"
          />
          <!-- 已有锚点在编辑位置提供显式删除入口，不再让用户猜测“清空文字后完成”。 -->
          <el-button
            v-if="anchorDraft.id"
            class="anchor-editor-delete"
            text
            native-type="button"
            :aria-label="t('editor.anchorDelete')"
            :disabled="anchorSaving"
            @click="deleteCurrentAnchor"
          >
            <el-icon aria-hidden="true"><Delete /></el-icon><span>{{ t('editor.anchorDeleteShort') }}</span>
          </el-button>
          <el-button
            class="anchor-editor-confirm"
            type="primary"
            native-type="button"
            :loading="anchorSaving"
            :disabled="anchorSaving"
            @click="saveAnchor"
          >
            <el-icon aria-hidden="true"><Check /></el-icon>
            <span>{{ t('editor.anchorComplete') }}</span>
          </el-button>
          <p v-if="error" class="anchor-editor-error" role="alert">{{ error }}</p>
        </section>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="detail-tag-picker">
        <div v-if="tagPickerOpen" class="detail-tag-picker-layer" @click.self="closeTagPicker">
          <section
            id="detail-tag-picker"
            class="detail-tag-picker"
            role="dialog"
            aria-modal="true"
            :aria-label="t('editor.tags')"
            :style="detailAmbientStyle"
            @keydown.esc.prevent="closeTagPicker"
          >
            <header class="detail-tag-picker-header">
              <h2>{{ t('editor.tags') }}</h2>
              <button type="button" :aria-label="t('common.close')" @click="closeTagPicker"><el-icon aria-hidden="true"><Close /></el-icon></button>
            </header>
            <div class="detail-tag-picker-input">
              <el-input
                v-model="detailTagQuery"
                :aria-label="t('editor.tagSearchPlaceholder')"
                :placeholder="t('editor.tagSearchPlaceholder')"
                maxlength="50"
                @update:model-value="handleTagQueryInput"
                @keyup.enter.prevent="addTypedDetailTag"
              />
              <el-button type="primary" :disabled="!detailTagQuery.trim() || tagSaving" :loading="tagSaving" @click="addTypedDetailTag">{{ t('editor.tagAdd') }}</el-button>
            </div>
            <p v-if="tagSearchError" class="profile-error" role="alert">{{ tagSearchError }}</p>
            <p v-else-if="tagSaveError" class="profile-error" role="alert">{{ tagSaveError }}</p>
            <p v-else-if="tagSaveStatus" class="tag-save-status" role="status">{{ tagSaveStatus }}</p>
            <div class="detail-tag-picker-list">
              <button
                v-for="name in detailTagOptions"
                :key="name"
                type="button"
                :class="{ selected: tagNames.includes(name) }"
                :aria-pressed="tagNames.includes(name)"
                :disabled="tagSaving"
                @click="toggleDetailTag(name)"
              >
                <el-icon v-if="tagNames.includes(name)" aria-hidden="true"><Check /></el-icon>
                <span>{{ name }}</span>
              </button>
              <p v-if="!detailTagOptions.length && !tagOptionsLoading">{{ t('editor.tagPickerEmpty') }}</p>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <div
        ref="zoomLayer"
        class="inspiration-zoom-layer"
        :class="{ 'is-active': zoomActive, 'is-fullscreen': zoomFullscreen }"
        :style="anchorDisplayStyle"
        :aria-hidden="!zoomActive"
        :aria-modal="zoomFullscreen ? 'true' : 'false'"
        role="dialog"
        @click.self="onZoomLayerClick"
        @keydown.esc.prevent="closeInspirationViewer"
        @mousedown="beginFullscreenMouse"
        @wheel.prevent="onFullscreenWheel"
        @touchstart="beginFullscreenPinch"
        @touchmove="moveFullscreenPinch"
        @touchend="endFullscreenPinch"
        @touchcancel="cancelFullscreenPinch"
      >
        <div ref="zoomShell" class="inspiration-zoom-image" @click="onZoomImageClick">
          <canvas ref="zoomCanvas" role="img" :aria-label="t('editor.fullscreenImage')"></canvas>
          <div class="inspiration-zoom-anchors" aria-hidden="true">
            <span
              v-for="anchor in visibleAnchors"
              :key="anchor.id"
              class="inspiration-zoom-anchor"
              :style="{ left: anchor.left, top: anchor.top, '--anchor-label-scale': anchor.labelScale }"
            >
              <span class="inspiration-zoom-anchor-body">
                <ImageAnchorMarker />
                <span class="inspiration-zoom-anchor-title">{{ anchor.title }}</span>
                <span v-if="anchor.description" class="inspiration-zoom-anchor-description">{{ anchor.description }}</span>
              </span>
            </span>
          </div>
        </div>
        <button
          v-if="zoomFullscreen"
          ref="zoomCloseButton"
          type="button"
          class="inspiration-zoom-close"
          :aria-label="t('common.close')"
          @click="closeInspirationViewer"
        ><el-icon aria-hidden="true"><Close /></el-icon></button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 图片占据主要工作区；桌面使用悬浮工具 Dock，手机沿底部安全区铺满。 */
.editor-main { padding-top: 12px; padding-bottom: 156px; }
.editor-page.is-detail .editor-main { padding-bottom: 28px; }
.image-detail-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.detail-back { display: grid; place-items: center; width: 44px; height: 44px; border: 1px solid var(--line); border-radius: 50%; color: var(--ink); background: var(--surface); }
.detail-back:hover { background: var(--accent-soft); color: var(--accent); }
.detail-back:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.detail-more { width: 44px; height: 44px; font-size: 22px; }
.editor-workspace { display: block; }
/* r48：图片翻页轨道，参考策划脚本翻页：100% 页宽、12px 页间距、1:1 跟手与 320ms 吸附；静止时仅当前页。 */
.detail-stage-pager { position: relative; overflow: hidden; }
.detail-stage-track { display: flex; gap: 12px; will-change: transform; transition: transform .3s cubic-bezier(.22, .61, .36, 1); }
.detail-stage-track.is-dragging,
.detail-stage-track.is-instant { transition: none; }
.detail-stage-page { position: relative; flex: 0 0 100%; min-width: 0; }
.detail-stage-preview { position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; height: calc(100dvh - 228px); min-height: 280px; background: #09090b; }
.detail-stage-preview.is-handoff { position: absolute; z-index: 2; inset: 0; height: auto; min-height: 0; }
.detail-stage-preview-image { position: relative; z-index: 1; display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; user-select: none; -webkit-user-drag: none; }
.detail-preview-frame { position: relative; z-index: 1; flex: 0 0 auto; }
.detail-preview-frame .detail-stage-preview-image { width: 100%; height: 100%; max-width: none; max-height: none; object-fit: fill; }
/* 当前画布与相邻预览必须共用同一背景框、裁切比例和滤镜；否则切换时外扩背景会长宽变化并出现亮暗跳变。 */
.detail-stage-preview-backdrop,
.canvas-backdrop { position: absolute; inset: -44px; width: calc(100% + 88px); height: calc(100% + 88px); max-width: none; max-height: none; filter: blur(34px) saturate(1.18); opacity: .58; transform: scale(1.04); pointer-events: none; }
.detail-stage-preview-backdrop { z-index: 0; object-fit: cover; }
.canvas-backdrop { z-index: -1; }
.detail-stage-preview-placeholder { position: absolute; inset: 0; background: radial-gradient(circle at 50% 45%, rgb(255 255 255 / 6%), transparent 62%), #09090b; }
.detail-caption-viewport { overflow: hidden; margin-top: 12px; }
.detail-caption-track { display: flex; gap: 12px; will-change: transform; transition: transform .3s cubic-bezier(.22, .61, .36, 1); }
.detail-caption-track.is-dragging,
.detail-caption-track.is-instant { transition: none; }
.detail-caption-page { flex: 0 0 100%; min-width: 0; }
.editor-page.is-pager-dragging .detail-caption,
.editor-page.is-pager-turning .detail-caption { pointer-events: none; }
.canvas-stage { height: calc(100dvh - 228px); min-height: 280px; max-height: none; background-image: none; border: 0; background-color: var(--surface-soft); isolation: isolate; }
.is-detail .canvas-stage { background-color: #09090b; }
.is-detail .editor-canvas-wrap { box-shadow: none; }
.image-edit-dock { position: fixed; z-index: 45; bottom: 20px; left: calc(50% + 112px); transform: translateX(-50%); display: flex; flex-wrap: wrap; align-items: center; gap: 12px; max-width: calc(100% - 290px); padding: 8px; border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent); border-radius: 24px; background: radial-gradient(150% 180% at 8% 0%, color-mix(in srgb, var(--detail-ambient, var(--accent)) 20%, transparent), transparent 58%), linear-gradient(180deg, rgb(255 255 255 / 24%), rgb(255 255 255 / 5%)), color-mix(in srgb, var(--ink) 7%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 50%), inset 0 -1px 0 rgb(0 0 0 / 8%), 0 12px 34px rgb(0 0 0 / 15%); backdrop-filter: blur(30px) saturate(190%); -webkit-backdrop-filter: blur(30px) saturate(190%); }
.detail-image-actions-layer { position: fixed; z-index: 2600; inset: 0; display: flex; align-items: flex-end; justify-content: center; padding: 16px max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); background: rgb(8 12 10 / 18%); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); }
.detail-image-actions-sheet { width: min(520px, 100%); padding: 10px 12px 14px; border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent); border-radius: 20px; background: color-mix(in srgb, var(--surface-overlay) 96%, transparent); box-shadow: 0 1px 2px rgb(0 0 0 / 8%), 0 18px 54px rgb(0 0 0 / 18%); outline: none; }
.detail-image-actions-handle { display: block; width: 34px; height: 4px; margin: 0 auto 10px; border-radius: 99px; background: color-mix(in srgb, var(--ink) 18%, transparent); }
.detail-image-actions-heading { display: flex; min-height: 38px; align-items: center; justify-content: space-between; gap: 12px; padding: 0 2px 8px; }
.detail-image-actions-heading h2 { margin: 0; color: var(--ink); font-size: 15px; font-weight: 500; letter-spacing: 0; }
.detail-image-actions-close { display: grid; width: 36px; height: 36px; place-items: center; padding: 0; border: 0; border-radius: 10px; background: var(--surface-soft); color: var(--muted); cursor: pointer; font-size: 17px; }
.detail-image-actions-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.detail-image-actions-grid button { display: grid; min-height: 74px; place-items: center; align-content: center; gap: 7px; padding: 8px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface-soft); color: var(--ink-soft); cursor: pointer; font: inherit; font-size: 12px; }
.detail-image-actions-grid button .el-icon { font-size: 22px; }
.detail-image-actions-grid button:active:not(:disabled) { transform: scale(.98); }
.detail-image-actions-grid button.is-danger { border-color: color-mix(in srgb, var(--danger) 22%, var(--line)); color: var(--danger); }
.detail-image-actions-enter-active, .detail-image-actions-leave-active { transition: opacity 160ms ease; }
.detail-image-actions-enter-active .detail-image-actions-sheet, .detail-image-actions-leave-active .detail-image-actions-sheet { transition: transform 200ms cubic-bezier(.22, 1, .36, 1); }
.detail-image-actions-enter-from, .detail-image-actions-leave-to { opacity: 0; }
.detail-image-actions-enter-from .detail-image-actions-sheet, .detail-image-actions-leave-to .detail-image-actions-sheet { transform: translateY(18px); }
.detail-caption { display: grid; align-content: start; gap: 9px; max-width: 760px; margin: 0 auto; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--line) 76%, transparent); border-radius: 18px; background: var(--surface); box-shadow: 0 1px 2px rgb(30 30 60 / 4%), 0 6px 18px rgb(80 82 130 / 5%); color: var(--ink); }
.detail-caption-page.is-preview .detail-caption { pointer-events: none; }
.detail-caption p { margin: 0; color: var(--ink-soft); font-size: 14px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.detail-note-editor { min-height: 0; }
.detail-note-trigger { display: flex; width: 100%; min-height: 32px; align-items: flex-start; padding: 0; border: 0; background: transparent; color: var(--ink); cursor: text; font: inherit; font-size: 13px; line-height: 1.55; text-align: left; overflow-wrap: anywhere; touch-action: manipulation; }
.detail-note-trigger, .detail-note-readonly { font-size: 13px; line-height: 1.55; letter-spacing: 0; }
.detail-note-readonly { min-height: 32px; }
.detail-note-trigger > span { width: 100%; }
.detail-note-lines, .detail-note-readonly { display: grid; width: 100%; gap: 2px; color: var(--ink-soft); }
.detail-note-lines > span, .detail-note-readonly > span { display: block; overflow-wrap: anywhere; white-space: pre-wrap; }
.detail-note-trigger .is-placeholder, .detail-note-readonly.is-placeholder { color: color-mix(in srgb, var(--muted) 72%, transparent); font-size: 12px; font-weight: 400; letter-spacing: 0; line-height: 1.55; }
.detail-note-trigger:hover { color: var(--ink); }
.detail-note-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 12px; }
.detail-note-editor :deep(.el-textarea__inner) { min-height: 28px !important; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; color: var(--ink); font: inherit; font-size: 13px; line-height: 1.55; }
.detail-note-editor :deep(.el-textarea__inner:focus) { box-shadow: none; }
.detail-tag-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.detail-tag-row.has-note { padding-top: 8px; border-top: 1px solid color-mix(in srgb, var(--line) 65%, transparent); }
.detail-tag-pill, .detail-tag-more { position: relative; display: inline-flex; min-height: 30px; align-items: center; justify-content: center; gap: 4px; overflow: hidden; padding: 5px 10px; border: 1px solid transparent; border-radius: 999px; background: var(--surface-soft); color: var(--ink-soft); cursor: pointer; font: inherit; font-size: 11.5px; letter-spacing: 0; line-height: 1; white-space: nowrap; touch-action: manipulation; user-select: none; -webkit-touch-callout: none; }
.detail-tag-pill:hover, .detail-tag-more:hover { border-color: color-mix(in srgb, var(--ink) 18%, transparent); color: var(--ink); }
.detail-tag-pill:focus-visible, .detail-tag-more:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.detail-tag-pill.is-pressing { border-color: color-mix(in srgb, var(--accent) 46%, transparent); background: color-mix(in srgb, var(--accent) 16%, var(--surface)); color: var(--ink); transform: scale(.97); }
.detail-tag-pill.is-pressing::after { position: absolute; right: 9px; bottom: 4px; left: 9px; height: 2px; border-radius: 99px; background: var(--accent); content: ''; transform-origin: left; animation: detail-tag-hold 500ms linear forwards; }
.detail-tag-more { background: var(--accent-soft); color: var(--accent); }
.detail-tag-pill.is-static, .detail-tag-more.is-static { cursor: default; }
.detail-tag-more .el-icon { font-size: 12px; }
@keyframes detail-tag-hold { from { transform: scaleX(0); } to { transform: scaleX(1); } }
.detail-tag-picker-layer { position: fixed; z-index: 2003; inset: 0; display: flex; align-items: flex-end; justify-content: center; padding: 16px 12px calc(94px + env(safe-area-inset-bottom)); background: rgb(0 0 0 / 7%); }
.detail-tag-picker { display: flex; width: min(420px, 100%); max-height: min(54dvh, 460px); flex-direction: column; gap: 14px; overflow: hidden; padding: 16px; border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); border-radius: 28px; background: radial-gradient(130% 180% at 8% 0%, color-mix(in srgb, var(--detail-ambient, var(--accent)) 24%, transparent), transparent 60%), radial-gradient(120% 170% at 92% 100%, rgb(255 255 255 / 16%), transparent 58%), linear-gradient(180deg, rgb(255 255 255 / 25%), rgb(255 255 255 / 4%)), color-mix(in srgb, var(--ink) 8%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 62%), inset 0 -1px 0 rgb(0 0 0 / 9%), 0 24px 64px rgb(0 0 0 / 22%); backdrop-filter: blur(34px) saturate(200%); -webkit-backdrop-filter: blur(34px) saturate(200%); }
.detail-tag-picker-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.detail-tag-picker-header h2 { margin: 0; color: var(--ink); font-size: 18px; font-weight: 600; letter-spacing: -.02em; }
.detail-tag-picker-header button { display: grid; width: 40px; height: 40px; place-items: center; border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent); border-radius: 50%; background: color-mix(in srgb, var(--surface) 28%, transparent); color: var(--ink-soft); cursor: pointer; font-size: 17px; }
.detail-tag-picker-input { display: flex; align-items: center; gap: 8px; }
.detail-tag-picker-input :deep(.el-input) { flex: 1; min-width: 0; }
.detail-tag-picker-input :deep(.el-input__wrapper) { border-radius: 15px; background: color-mix(in srgb, var(--surface) 36%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 52%), 0 0 0 1px color-mix(in srgb, var(--ink) 9%, transparent); }
.detail-tag-picker-input .el-button { margin: 0; min-width: 72px; border-radius: 15px; }
.detail-tag-picker-list { display: flex; min-height: 56px; flex-wrap: wrap; align-content: flex-start; gap: 8px; overflow-y: auto; padding: 2px; overscroll-behavior: contain; }
.detail-tag-picker-list button { display: inline-flex; min-height: 38px; align-items: center; gap: 5px; padding: 8px 14px; border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--surface) 46%, transparent); color: var(--ink-soft); cursor: pointer; font: inherit; font-size: 13px; }
.detail-tag-picker-list button.selected { border-color: color-mix(in srgb, var(--accent) 34%, transparent); background: color-mix(in srgb, var(--accent) 17%, transparent); color: var(--accent-hover); }
.detail-tag-picker-list button:disabled { opacity: .52; cursor: wait; }
.detail-tag-picker-list button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.detail-tag-picker-list p { margin: 8px 2px; color: var(--muted); font-size: 13px; }
.detail-tag-picker-enter-active, .detail-tag-picker-leave-active { transition: opacity 180ms ease; }
.detail-tag-picker-enter-active .detail-tag-picker, .detail-tag-picker-leave-active .detail-tag-picker { transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease; }
.detail-tag-picker-enter-from, .detail-tag-picker-leave-to { opacity: 0; }
.detail-tag-picker-enter-from .detail-tag-picker, .detail-tag-picker-leave-to .detail-tag-picker { opacity: 0; transform: translateY(16px) scale(.98); }
.image-dock-tools { display: flex; gap: 4px; flex: 1; }
.image-dock-tools button { display: flex; flex: 1; min-width: 70px; min-height: 56px; flex-direction: column; justify-content: center; align-items: center; gap: 5px; padding: 6px 12px; border: 0; border-radius: 16px; background: transparent; color: var(--ink-soft); cursor: pointer; white-space: nowrap; font: inherit; font-size: 12px; }
.image-dock-tools button .el-icon { font-size: 22px; }
.image-dock-tools button:hover:not(:disabled), .image-dock-tools button.active { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-hover); }
.image-dock-tools button:disabled { opacity: .4; cursor: default; }
.image-dock-tools button:focus-visible { outline: 2px solid var(--accent); }
.image-dock-save { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 4px 8px; }
.image-dock-save .el-button { margin: 0; min-height: 40px; }
.image-dock-status { flex-basis: 100%; margin: 0; padding: 0 12px 6px; font-size: 12px; }
.image-tool-panel .control-section { padding: 16px 0; }
.image-tool-panel .control-section:first-child { padding-top: 0; }
.detail-tool-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding-bottom: 16px; border-bottom: 1px solid color-mix(in srgb, var(--ink) 8%, transparent); }
.detail-tool-actions .el-button { margin: 0; min-height: 40px; }
.export-section .section-title-row { margin-bottom: 10px; }
.export-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.export-actions .export-button { flex: 1 1 150px; margin: 0; min-height: 42px; }
.image-tool-panel :deep(.el-select__tags-text) { color: var(--ink); }
.basic-image-properties { margin: 0; padding-bottom: 16px; }
.image-tool-panel .metadata-scroll { height: auto; max-height: 45dvh; }
@media (max-width: 1023px) {
  .image-edit-dock { left: 50%; max-width: calc(100% - 32px); }
}
@media (max-width: 768px) {
  .editor-page { padding-bottom: 0 !important; }
  .editor-main { position: relative; width: 100%; margin: 0; padding: 0 0 150px !important; }
  .editor-page.is-detail .editor-main { display: flex; min-height: 100dvh; flex-direction: column; padding-bottom: calc(8px + env(safe-area-inset-bottom)) !important; }
  .editor-page.is-detail .editor-workspace { display: flex; width: 100%; min-height: 0; flex: 1 1 auto; flex-direction: column; align-items: stretch; }
  .editor-page.is-detail .editor-canvas-column { display: flex; width: 100%; min-width: 0; min-height: 0; flex: 1 1 auto; flex-direction: column; align-items: stretch; }
  .editor-page.is-detail .detail-stage-pager { min-height: min(58dvh, 560px); flex: 1 1 0; }
  .editor-page.is-detail .detail-stage-track { height: 100%; }
  .editor-page.is-detail .detail-stage-page { display: flex; height: 100%; flex-direction: column; }
  .image-detail-header { position: absolute; inset: var(--detail-top-safe, max(12px, env(safe-area-inset-top))) 12px auto; z-index: 4; margin: 0; pointer-events: none; }
  .image-detail-header > * { pointer-events: auto; }
  .detail-back, .detail-more { width: 48px; height: 48px; border: 1px solid rgb(255 255 255 / 28%); background: linear-gradient(145deg, rgb(255 255 255 / 12%), rgb(255 255 255 / 3%)), rgb(16 16 18 / 7%); color: #fff; text-shadow: 0 1px 3px rgb(0 0 0 / 38%); backdrop-filter: blur(26px) saturate(180%); -webkit-backdrop-filter: blur(26px) saturate(180%); box-shadow: inset 0 1px 0 rgb(255 255 255 / 34%), 0 8px 26px rgb(0 0 0 / 11%); transition: transform 160ms ease, background-color 160ms ease; }
  .detail-more { --el-button-bg-color: transparent; --el-button-border-color: transparent; --el-button-hover-bg-color: rgb(255 255 255 / 16%); --el-button-hover-border-color: transparent; --el-button-active-bg-color: rgb(255 255 255 / 24%); --el-button-active-border-color: transparent; }
  .detail-back:active, .detail-more:active { transform: scale(.94); }
  .canvas-stage { width: 100%; height: auto; min-height: 0; aspect-ratio: 2 / 3; border-radius: 0; background-color: var(--surface-soft); touch-action: pan-y; }
  .editor-page.is-detail .canvas-stage { height: auto; min-height: 0; max-height: none; flex: 1 1 auto; aspect-ratio: auto; background-color: #09090b; }
  .detail-stage-preview { height: auto; min-height: 0; flex: 1 1 auto; aspect-ratio: auto; }
  .detail-stage-preview.is-handoff { flex: none; aspect-ratio: auto; }
  /* 相邻预览与当前画布共用同一层上下渐隐，避免背景外扩层从亮变暗。 */
  .editor-page.is-detail .canvas-stage::after,
  .editor-page.is-detail .detail-stage-preview::after { position: absolute; z-index: 0; inset: 0; background: linear-gradient(180deg, rgb(0 0 0 / 9%), transparent 18%, transparent 82%, rgb(0 0 0 / 6%)); content: ''; pointer-events: none; }
  .editor-page.is-detail .editor-canvas-wrap { z-index: 1; box-shadow: none; }
  .preview-ready .editor-canvas { cursor: crosshair; -webkit-touch-callout: none; }
  .editor-page.is-editing .canvas-stage { height: calc(100dvh - 280px); }
  /* 固定说明区高度，翻页时相邻备注长短不同也不会挤压图片舞台；长备注在卡片内部滚动。 */
  .detail-caption-viewport { height: 132px; }
  .detail-caption-track { height: 100%; align-items: stretch; }
  .detail-caption-page { display: flex; min-height: 0; }
  .detail-caption { gap: 8px; margin: 0 12px; padding: 10px 12px; border-radius: 18px; flex: 1; min-width: 0; max-height: 100%; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
  .detail-caption::-webkit-scrollbar { display: none; }
  .detail-note-trigger, .detail-note-readonly { letter-spacing: -.004em; }
  .detail-note-trigger { min-height: 30px; padding: 0; font-size: 13px; line-height: 1.55; }
  .detail-note-readonly { min-height: 30px; }
  .detail-note-editor :deep(.el-textarea__inner) { min-height: 28px !important; padding: 0; font-size: 13.5px; letter-spacing: -.006em; line-height: 1.55; }
  .detail-tag-row { flex-wrap: nowrap; gap: 6px; overflow-x: auto; padding: 0 0 2px; scrollbar-width: none; overscroll-behavior-inline: contain; }
  .detail-tag-row.has-note { padding-top: 8px; }
  .detail-tag-row::-webkit-scrollbar { display: none; }
  .detail-tag-pill, .detail-tag-more { min-height: 30px; flex: 0 0 auto; padding: 5px 10px; font-size: 11.5px; }
  .detail-tag-more { position: sticky; right: 0; box-shadow: -10px 0 12px -12px rgb(0 0 0 / 22%); }
  .image-edit-dock { right: 12px; bottom: calc(10px + env(safe-area-inset-bottom)); left: 12px; transform: none; max-width: none; overflow: hidden; padding: 7px; gap: 4px; border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); border-radius: 24px; background: radial-gradient(120% 180% at 10% 0%, color-mix(in srgb, var(--detail-ambient, var(--accent)) 24%, transparent), transparent 58%), radial-gradient(120% 170% at 90% 100%, rgb(255 255 255 / 16%), transparent 58%), linear-gradient(180deg, rgb(255 255 255 / 25%), rgb(255 255 255 / 4%)), color-mix(in srgb, var(--ink) 8%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 62%), inset 0 -1px 0 rgb(0 0 0 / 9%), 0 14px 38px rgb(0 0 0 / 16%); backdrop-filter: blur(32px) saturate(200%); -webkit-backdrop-filter: blur(32px) saturate(200%); }
  .image-edit-dock::before { position: absolute; z-index: 0; inset: 0; border-radius: inherit; background: linear-gradient(118deg, rgb(255 255 255 / 18%), transparent 38%, rgb(255 255 255 / 5%) 76%, transparent); content: ''; pointer-events: none; }
  .image-dock-tools { flex-basis: 100%; }
  .image-dock-tools button { min-width: 0; min-height: 54px; gap: 4px; padding: 5px 6px; border-radius: 18px; font-size: 11px; }
  .image-dock-tools button .el-icon { font-size: 21px; }
  .image-dock-tools button:active:not(:disabled) { transform: scale(.96); }
  .image-dock-save { width: 100%; padding-top: 6px; border-top: 1px solid var(--line); }
  .image-dock-save .el-button:last-child { margin-left: auto; }
  .watermark-dock { right: 10px; bottom: calc(10px + env(safe-area-inset-bottom)); left: 10px; width: calc(100% - 20px); gap: 8px 12px; padding: 10px 12px; }
  .watermark-dock-copy { flex-basis: 100%; }
  .watermark-size-control { flex-basis: 100%; }
  .watermark-dock-actions { flex-basis: 100%; justify-content: flex-end; margin-left: 0; }
}

.image-anchor.is-draft { pointer-events: none; opacity: .92; }
.image-anchor.is-draft .image-anchor-title,
.image-anchor.is-draft .image-anchor-description { cursor: default; pointer-events: none; }
.image-anchor.is-preview .image-anchor-body,
.image-anchor.is-preview .image-anchor-title,
.image-anchor.is-preview .image-anchor-description { cursor: default; pointer-events: none; }
/* 尚未输入标题时保留一小段黄色定位线，开始输入后由标题自身绘制等宽下划线。 */
.image-anchor-draft-rule { position: absolute; top: 0; left: 0; width: calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * 2.8); height: max(1px, calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * .10)); border-radius: 999px; background: #f3e600; box-shadow: 0 1px 3px rgb(0 0 0 / 28%); transform: translateY(-50%); }
/* 正在编辑的锚点标题左侧提供文字缩放手柄；手柄可独立接收指针和键盘事件。 */
.image-anchor-resize { position: absolute; top: -10px; left: 8px; width: 18px; height: 18px; border: 2px solid #fff; border-radius: 50%; background: #f3e600; box-shadow: 0 2px 8px rgb(0 0 0 / 28%); cursor: nwse-resize; pointer-events: auto; touch-action: none; }
.image-anchor-resize::after { position: absolute; right: 4px; bottom: 4px; width: 7px; height: 7px; border-right: 1.5px solid rgb(23 23 23 / 60%); border-bottom: 1.5px solid rgb(23 23 23 / 60%); content: ''; }
.image-anchor-resize:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
/* 水印预览保持与导出一致的字体、颜色和阴影；拖动和放置都不会改写图片文档。 */
.image-watermark { position: absolute; z-index: 6; display: block; color: rgb(255 255 255 / 86%); font-family: var(--font-ui); font-weight: 700; line-height: 1; text-shadow: 0 2px 8px rgb(0 0 0 / 45%); white-space: nowrap; cursor: move; user-select: none; touch-action: none; transform: translate(-50%, -50%); }
.watermark-mode .image-anchor { opacity: .5; pointer-events: none; }
.canvas-stage.watermark-active .editor-canvas { cursor: crosshair; }
.watermark-dock { position: fixed; z-index: 60; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); left: 16px; display: flex; width: min(720px, calc(100% - 32px)); flex-wrap: wrap; align-items: center; gap: 10px 14px; margin: 0 auto; padding: 10px 14px; border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); border-radius: 22px; background: radial-gradient(140% 180% at 8% 0%, color-mix(in srgb, var(--detail-ambient, var(--accent)) 20%, transparent), transparent 58%), linear-gradient(180deg, rgb(255 255 255 / 24%), rgb(255 255 255 / 4%)), color-mix(in srgb, var(--ink) 8%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 58%), 0 16px 42px rgb(0 0 0 / 18%); backdrop-filter: blur(30px) saturate(190%); -webkit-backdrop-filter: blur(30px) saturate(190%); }
.watermark-dock-copy { display: grid; min-width: 0; flex: 1 1 200px; gap: 2px; }
.watermark-dock-copy strong { color: var(--ink); font-size: 13px; }
.watermark-dock-copy span { color: var(--muted); font-size: 12px; line-height: 1.4; }
.watermark-size-control { display: grid; min-width: 0; flex: 1 1 220px; grid-template-columns: auto minmax(80px, 1fr) auto; align-items: center; gap: 8px; color: var(--ink-soft); font-size: 12px; }
.watermark-size-control :deep(.el-slider) { margin: 0; }
.watermark-size-control output { min-width: 38px; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
.watermark-dock-actions { display: flex; flex: 0 0 auto; gap: 8px; margin-left: auto; }
.watermark-dock-actions .el-button { margin: 0; min-height: 40px; }
.anchor-editor-dismiss-layer { position: fixed; z-index: 2499; inset: 0; background: transparent; touch-action: none; }
.anchor-inline-editor { position: fixed; z-index: 2500; right: 0; bottom: var(--anchor-keyboard-bottom, 0px); left: 0; display: flex; min-height: 52px; align-items: center; gap: 8px; padding: 6px max(12px, env(safe-area-inset-right)) max(6px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left)); border: 0; background: rgb(12 13 15 / 94%); color: #fff; box-shadow: none; backdrop-filter: blur(18px) saturate(140%); -webkit-backdrop-filter: blur(18px) saturate(140%); }
.anchor-editor-input { min-width: 0; flex: 1; }
.anchor-editor-input :deep(.el-textarea__inner) { min-height: 38px !important; max-height: 92px; padding: 6px 2px; border: 0; border-radius: 0; background: transparent !important; background-image: none !important; box-shadow: none !important; color: #fff; font-size: 15px; line-height: 1.4; resize: none; }
.anchor-editor-input :deep(.el-textarea__inner::placeholder) { color: rgb(255 255 255 / 52%); }
.anchor-editor-input :deep(.el-textarea__inner:focus) { box-shadow: none; }
.anchor-editor-delete.el-button { min-height: 38px; flex: 0 0 auto; margin: 0; padding: 0 5px; color: #ffb4ac !important; font-size: 13px; font-weight: 600; }
.anchor-editor-delete.el-button:hover, .anchor-editor-delete.el-button:focus { color: #fff !important; }
.anchor-editor-delete .el-icon { margin-right: 2px; font-size: 15px; }
.anchor-editor-confirm.el-button { min-width: 76px; min-height: 38px; flex: 0 0 auto; margin: 0; padding: 0 13px; border: 0; border-radius: 14px; background: #f3e600 !important; background-image: none !important; box-shadow: none !important; color: #171717 !important; font-size: 13px; font-weight: 700; opacity: 1; }
.anchor-editor-confirm.el-button:hover, .anchor-editor-confirm.el-button:focus { border: 0; background: #fff33d !important; color: #171717 !important; }
.anchor-editor-confirm.el-button.is-disabled { background: #f3e600 !important; color: rgb(23 23 23 / 46%) !important; opacity: 1; }
.anchor-editor-confirm:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.anchor-editor-confirm .el-icon { margin-right: 4px; }
.anchor-editor-error { position: absolute; left: max(14px, env(safe-area-inset-left)); bottom: calc(100% + 6px); margin: 0; color: #ffb4ac; font-size: 12px; line-height: 1.5; text-shadow: 0 1px 3px #000; }
.anchor-editor-enter-active, .anchor-editor-leave-active { transition: opacity 160ms ease, transform 180ms cubic-bezier(.22, 1, .36, 1); }
.anchor-editor-enter-from, .anchor-editor-leave-to { opacity: 0; transform: translateY(14px); }
.inspiration-zoom-layer { position: fixed; z-index: 2400; inset: 0; overflow: hidden; background: transparent; opacity: 0; visibility: hidden; pointer-events: none; touch-action: none; isolation: isolate; }
.inspiration-zoom-layer.is-active { opacity: 1; visibility: visible; }
.inspiration-zoom-layer.is-fullscreen { pointer-events: auto; }
.inspiration-zoom-image { position: absolute; transform-origin: center; will-change: transform; }
.inspiration-zoom-layer.is-fullscreen .inspiration-zoom-image { cursor: grab; user-select: none; }
.inspiration-zoom-layer.is-fullscreen .inspiration-zoom-image:active { cursor: grabbing; }
.inspiration-zoom-image canvas { display: block; width: 100%; height: 100%; }
.inspiration-zoom-anchors { position: absolute; z-index: 1; inset: 0; pointer-events: none; }
.inspiration-zoom-anchor {
  --anchor-marker-dot-size: calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * .48);
  --anchor-marker-description-gap: calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * .08);
  position: absolute;
  width: 0;
  height: 0;
  color: #fff;
  transform: scale(var(--zoom-anchor-inverse, 1));
  transform-origin: 0 0;
}
/* 全屏层沿用详情页的黄色落点与上下文字布局，并用反向缩放保持屏幕字号稳定。 */
.inspiration-zoom-anchor-body { position: absolute; top: 0; left: 0; width: min(260px, 52vw); text-shadow: 0 1px 3px rgb(0 0 0 / 55%); }
.inspiration-zoom-anchor-title { position: absolute; bottom: 0; left: 0; display: block; width: max-content; max-width: 100%; color: #fff; font-size: calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1)); font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }
.inspiration-zoom-anchor-title::after { position: absolute; right: 0; bottom: -1px; left: 0; height: max(1px, calc(var(--anchor-title-font-size, 10px) * var(--anchor-label-scale, 1) * .10)); border-radius: 999px; background: #f3e600; box-shadow: 0 1px 3px rgb(0 0 0 / 28%); content: ''; }
.inspiration-zoom-anchor-description { position: absolute; top: calc(var(--anchor-marker-dot-size) / 2 + var(--anchor-marker-description-gap)); left: 0; display: block; width: max-content; max-width: 100%; color: rgb(255 255 255 / 76%); font-size: calc(var(--anchor-desc-font-size, 9px) * var(--anchor-label-scale, 1)); line-height: 1.45; overflow-wrap: anywhere; white-space: pre-wrap; }
.inspiration-zoom-close { position: absolute; z-index: 2; top: var(--detail-top-safe, max(12px, env(safe-area-inset-top))); right: max(12px, env(safe-area-inset-right)); display: grid; width: 48px; height: 48px; place-items: center; border: 1px solid rgb(255 255 255 / 30%); border-radius: 50%; background: rgb(255 255 255 / 12%); color: #fff; cursor: pointer; font-size: 22px; backdrop-filter: blur(24px) saturate(180%); -webkit-backdrop-filter: blur(24px) saturate(180%); box-shadow: inset 0 1px 0 rgb(255 255 255 / 34%), 0 8px 26px rgb(0 0 0 / 28%); }
.inspiration-zoom-close:active { transform: scale(.94); }
.inspiration-zoom-close:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
:global(body.inspiration-zoom-open) { overflow: hidden !important; overscroll-behavior: none; }
:global(body.image-detail-route .el-popper.is-dark) { border: 1px solid rgb(255 255 255 / 24%); border-radius: 12px; background: linear-gradient(180deg, rgb(255 255 255 / 18%), rgb(255 255 255 / 4%)), rgb(16 16 18 / 46%); color: #fff; backdrop-filter: blur(22px) saturate(180%); -webkit-backdrop-filter: blur(22px) saturate(180%); box-shadow: inset 0 1px 0 rgb(255 255 255 / 30%), 0 10px 28px rgb(0 0 0 / 18%); }
:global(body.image-detail-route .el-popper.is-dark .el-popper__arrow::before) { border-color: rgb(255 255 255 / 18%); background: rgb(48 48 52 / 64%); }
:global(.editor-glass-dialog.el-dialog), :global(.editor-glass-dialog.el-message-box) { overflow: hidden; border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); background: radial-gradient(140% 180% at 8% 0%, color-mix(in srgb, var(--detail-ambient, var(--accent)) 18%, transparent), transparent 62%), linear-gradient(180deg, rgb(255 255 255 / 20%), rgb(255 255 255 / 3%)), color-mix(in srgb, var(--ink) 8%, transparent); box-shadow: inset 0 1px 0 rgb(255 255 255 / 58%), 0 24px 70px rgb(0 0 0 / 24%); backdrop-filter: blur(34px) saturate(190%); -webkit-backdrop-filter: blur(34px) saturate(190%); }
:global(.editor-glass-dialog .el-dialog__header), :global(.editor-glass-dialog .el-message-box__header) { border-bottom: 1px solid color-mix(in srgb, var(--ink) 8%, transparent); }
:global(.editor-glass-message.el-message) { border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent); background: linear-gradient(180deg, rgb(255 255 255 / 20%), rgb(255 255 255 / 3%)), color-mix(in srgb, var(--ink) 8%, transparent); backdrop-filter: blur(26px) saturate(180%); -webkit-backdrop-filter: blur(26px) saturate(180%); box-shadow: inset 0 1px 0 rgb(255 255 255 / 48%), 0 14px 38px rgb(0 0 0 / 18%); }
@media (prefers-reduced-motion: reduce) {
  .detail-back, .detail-more, .image-dock-tools button, .detail-tag-picker, .detail-tag-picker-layer, .anchor-editor-enter-active, .anchor-editor-leave-active, .detail-image-actions-enter-active, .detail-image-actions-leave-active { transition: none; }
}
</style>

<style scoped>
/* 预览快照在画布上方，保留可见、可点按的返回和属性按钮。 */
.image-detail-header { z-index: 2; }
.image-dock-tools button { min-width: 58px; }
@media (min-width: 769px) { .image-detail-header { position: relative; } }
@media (max-width: 768px) { .image-dock-tools button { min-width: 0; } }
@media (prefers-reduced-motion: reduce) {
  .detail-stage-track { transition: none; }
  .detail-caption { transition: none; }
}
</style>

<style scoped>
.editor-load-error { position: relative; z-index: 2; padding: 12px; border-radius: 12px; background: var(--surface); }
</style>
