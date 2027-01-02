<script setup lang="ts">
import { capturePreparedOrigin } from '../motion/navigationMotion'
import { prepareListImage } from '../motion/imageMotion'
import { inspirationDetails, inspirationDetailKey, preloadInspirationDetail, prepareDetailRecord } from '../images/detailImages'
import ContentZoom from '../components/ContentZoom.vue'
import { computed, nextTick, onActivated, onDeactivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { registerMenu, openMenu, updateMenu, menuState } from '../context-menu/menu'
import { ElMessage, ElMessageBox } from 'element-plus'
import { createGalleryImageMenu, type GalleryMenuProject } from '../context-menu/galleryImageMenu'
import { createLongPress } from '../context-menu/longPress'
import { gallerySnapshot, saveGallerySnapshot, clearGallerySnapshot } from '../context-menu/galleryNavigation'
import { clearGalleryDetailSequence, galleryDetailSequenceForScope, saveGalleryDetailSequence } from '../galleryDetailSequence'
import { appendInspirationToProject } from '../projects/attachInspiration'
import { originalExportFormat } from '../images/exportImage'
import { exportFile, FileExportError } from '../platform'
import { imageSaveFailureReasonKey } from '../fileExportFeedback'
import { useI18n } from 'vue-i18n'
import { ArrowDown, Check, Close, Delete, Download, PictureFilled, Plus, Search, Sort } from '@element-plus/icons-vue'
import CreateFab from '../components/CreateFab.vue'
import InspirationThumbnail from '../components/InspirationThumbnail.vue'
import InspirationCalendarSearch from '../components/InspirationCalendarSearch.vue'
import GallerySearchPanel from '../components/GallerySearchPanel.vue'
import { enqueueInspirationFiles, inspirationUploadState } from '../inspiration-upload/uploadStore'
import { useAuthStore } from '../stores/auth'
import type { InspirationLibraryFilters, InspirationProjectSummary, ProjectSummary } from '../api/types'
import { api } from '../api/client'
import { ApiError, isTransientRequestError, type InspirationRecord, type TagRecord } from '../api/types'
import { createGallerySearchState, galleryEmptyReason, galleryFilterSummary, gallerySearchKind, galleryTagIDsFromQuery, inspirationRequestOptions, type GalleryEmptyReason, type GallerySort, type GallerySearchState } from '../gallerySearch'
import { galleryChinaDay, galleryClampMonth, galleryDayAllowed, galleryMonthOf } from '../galleryCalendar'
import { GALLERY_KEYBOARD_ACTIVE_CLASS, GALLERY_KEYBOARD_BOTTOM_VAR, galleryKeyboardInset, galleryKeyboardOpen } from '../galleryKeyboard'
import {
  DEFAULT_GALLERY_COLUMNS, GALLERY_GRID_GAP, GALLERY_MOBILE_GRID_GAP, GALLERY_THUMBNAIL_RADIUS,
  galleryClickZoomTarget, galleryFocusRowOrder, nearestGalleryColumnCount,
} from './galleryGridLayout'

const { t, locale } = useI18n()
const router = useRouter()
const route = useRoute()
const active = ref(true)
let savedScroll = 0
let openedImageID = ''
// 离开前记录真实位置；激活发生在浏览器绘制之前，缩略图和筛选均沿用原实例。
onBeforeRouteLeave(to => {
  savedScroll = window.scrollY
  openedImageID = to.name === 'edit-inspiration' ? String(to.params.id) : ''
  // 离开图库去非详情页面时清理详情滑动序列；进入详情时保留，供详情页与返回图库使用。
  if (to.name !== 'edit-inspiration') clearGalleryDetailSequence()
})
onDeactivated(() => { active.value = false; openVersion += 1; menuVersion += 1; openingID.value = ''; suspendGalleryFocus(); gesture.cancel(); sortMenuOpen.value = false; clearGalleryKeyboard(); if (!managementBusy.value) exitManagement() })
onActivated(() => {
  active.value = true
  galleryKeyboardBaseline = window.innerHeight
  updateGalleryKeyboardViewport()
  window.scrollTo({ top: savedScroll, behavior: 'instant' as ScrollBehavior })
  // 拍摄策划标签通过查询参数进入图库时优先应用标签筛选，不恢复旧列表快照。
  if (applyRouteTagFilter()) { void loadPage(); return }
  // 批量上传完成返回图库时强制刷新，避免缓存列表看不到刚保存的图片。
  if (applyUploadedRefresh()) return
  // 共享队列在其它页面完成时，回到首页同步列表和日历数量，不恢复旧快照。
  if (applyUploadSettlementRefresh()) return
  // 在详情中左右滑到下一页后，可能加载了新的分页记录；返回图库时先并入列表，再刷新实际停留的图片。
  const detailSequence = galleryDetailSequenceForScope(scopeKey())
  if (detailSequence) {
    const known = new Set(items.value.map(item => item.business_id))
    const appended = detailSequence.records.filter(record => !known.has(record.business_id))
    if (appended.length) {
      items.value = [...items.value, ...appended]
      page.value = Math.max(page.value, detailSequence.page)
      total.value = detailSequence.total
    }
    if (detailSequence.currentId) openedImageID = detailSequence.currentId
  }
  // 已删除的图片返回后再次激活时不再重复请求，避免二次扣减总数。
  if (openedImageID && !items.value.some(item => item.business_id === openedImageID)) openedImageID = ''
  // 进入详情再返回时保留这次置中浏览；详情内切换到另一张时以当前查看的图片为中心。
  if (syncGalleryFocusTargetOnReturn(openedImageID)) scheduleGalleryFocusRecenter()
  // 详情可能保存了图片或标签，只更新对应记录；不清空列表、不重置分页或重新下载未变化的缩略图。
  if (openedImageID) {
    const id = openedImageID, scope = scopeKey()
    openedImageID = ''
    void api.inspiration(id).then(record => {
      if (!alive || !active.value || scope !== scopeKey()) return
      const index = items.value.findIndex(item => item.business_id === id)
      if (index >= 0) items.value[index] = record
      // 详情可能调整了项目关联或标签，返回后刷新日历数量与项目筛选统计。
      libraryRevision.value += 1
    }).catch(cause => {
      if (!alive || !active.value || scope !== scopeKey()) return
      // 详情页删除成功后返回时应立即移除失效卡片；瞬时网络失败仍保留原内容。
      if (cause instanceof ApiError && cause.status === 404) {
        const existed = items.value.some(item => item.business_id === id)
        items.value = items.value.filter(item => item.business_id !== id)
        if (existed) total.value = Math.max(0, total.value - 1)
        // 被删除的卡片就是当前中心目标时，退出焦点并恢复真实顺序，避免留下失效的置中状态。
        if (focusedImageID.value === id) clearGalleryFocus()
        libraryRevision.value += 1
      }
    })
  }
  const saved = gallerySnapshot(scopeKey(), history.state.galleryReturnKey)
  if (saved && saved.key === history.state.galleryReturnKey && saved.position === history.state.position) void nextTick(() => {
    if (!active.value || route.name !== 'gallery') return
    const card = galleryRoot.value?.querySelector<HTMLElement>(`[data-inspiration-card="${saved.imageID}"]`)
    const item = items.value.find(item => item.business_id === saved.imageID)
    if (card && item) showImageMenu(item, card, saved.x, saved.y, saved.menuScroll)
  })
})
const galleryRoot = ref<HTMLElement>()
const contentZoom = ref<InstanceType<typeof ContentZoom>>()
const loadMoreSentinel = ref<HTMLElement | null>(null)
const gridColumns = ref(DEFAULT_GALLERY_COLUMNS)
const gridZoom = ref(1)
/** 双指缩放期间关闭整网格 FLIP，避免每跨一档列数都为全部卡片测量并启动位移动画。 */
const gridPinching = ref(false)
/** 密集档点击后暂时置中的图片；仅在渲染层重排所在行，不改动列表真实排序。 */
const focusedImageID = ref('')
/** 焦点跳转时为对齐视口中线按需补足的最小上下留白；恢复普通列表时清零。 */
const focusSpacerTop = ref(0)
const focusSpacerBottom = ref(0)
/** 焦点飞行过渡期间隐藏真实目标卡片，由固定定位的克隆缩略图承担动画，结束后再显示真实卡片。 */
const focusGhostID = ref('')
let focusRecenterTimer: number | undefined
let focusRecenterVersion = 0
let galleryFocusScrollVersion = 0
let focusGhostCleanup: (() => void) | undefined
/** 立即终止焦点飞行过渡并恢复目标卡片显示；清理由动画完成、清除焦点或组件卸载触发。 */
function cancelGalleryFocusGhost(): void {
  focusGhostCleanup?.()
  focusGhostCleanup = undefined
}
/** 暂停焦点过渡与延迟定位，但保留目标、列数和留白，供进入详情等缓存页面后返回时恢复。 */
function suspendGalleryFocus(): void {
  cancelGalleryFocusGhost()
  if (focusRecenterTimer !== undefined) {
    window.clearTimeout(focusRecenterTimer)
    focusRecenterTimer = undefined
  }
  focusRecenterVersion += 1
  galleryFocusScrollVersion += 1
  focusGhostID.value = ''
}
/** 结束本次密集档焦点状态，恢复真实排序与原有滚动范围。 */
function clearGalleryFocus(): void {
  suspendGalleryFocus()
  focusedImageID.value = ''
  focusSpacerTop.value = 0
  focusSpacerBottom.value = 0
}
/**
 * 从详情返回时同步焦点目标。
 *
 * 置中目标仍在列表时保持；详情内切换并查看了另一张图片时，中心跟随当前图片；
 * 原目标已被删除时退出焦点。返回值表示目标是否改变，改变后需要重新对齐整行。
 */
function syncGalleryFocusTargetOnReturn(currentID: string): boolean {
  if (!focusedImageID.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS) return false
  if (currentID && currentID !== focusedImageID.value && items.value.some(item => item.business_id === currentID)) {
    focusedImageID.value = currentID
    return true
  }
  if (!items.value.some(item => item.business_id === focusedImageID.value)) clearGalleryFocus()
  return false
}
const gridNavTop = ref(0)
const gridNavThumbTop = ref(0)
const gridNavVisible = ref(false)
const gridNavTrack = ref<HTMLElement>()
const gridNavThumb = ref<HTMLElement>()
let gridNavFrame = 0
let gridTouchDistance = 0
let gridTouchZoom = 1
let gridBaseColumns = DEFAULT_GALLERY_COLUMNS
const gridNavDragging = ref(false)
const scopeKey = () => `${auth.sessionID}:${auth.orgid}:${auth.sessionVersion}:${auth.user?.business_id ?? ''}`
let appliedRouteTagQuery = ''
let appliedUploadedQuery = ''
let appliedUploadRevision = inspirationUploadState.settledRevision
/** 最近一次成功应用于当前列表的请求参数；详情滑动取下一页必须沿用它，不能读取仍在防抖中的表单值。 */
let appliedRequest: ReturnType<typeof inspirationRequestOptions> | null = null
/** 上传页完成保存后带回一次性标记，刷新列表并清理地址，避免后续导航重复刷新。 */
function applyUploadedRefresh(): boolean {
  const raw = typeof route.query.uploaded === 'string' ? route.query.uploaded : ''
  if (!raw || raw === appliedUploadedQuery) return false
  appliedUploadedQuery = raw
  appliedUploadRevision = inspirationUploadState.settledRevision
  void router.replace({ name: 'gallery' })
  libraryRevision.value += 1
  void loadPage()
  return true
}
/** 共享队列全部结束时刷新图库和日历；离开首页期间结束的任务在重新激活时补刷新。 */
function applyUploadSettlementRefresh(): boolean {
  const revision = inspirationUploadState.settledRevision
  if (revision === appliedUploadRevision) return false
  appliedUploadRevision = revision
  libraryRevision.value += 1
  void loadPage()
  return true
}
watch(() => inspirationUploadState.settledRevision, () => {
  if (active.value && route.name === 'gallery') applyUploadSettlementRefresh()
})

/** 灵感库右下角加号直接打开系统相册/图片选择器，选中后立即进入共享上传队列。 */
const uploadInput = ref<HTMLInputElement | null>(null)
function openUploadPicker(): void {
  uploadInput.value?.click()
}
function onUploadInput(event: Event): void {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  enqueueInspirationFiles(files)
}
/** 读取策划页标签跳转参数，只接受合法标签 UUID，并立即清理地址避免误导后续导航。 */
function applyRouteTagFilter(): boolean {
  const raw = typeof route.query.tags === 'string' ? route.query.tags : ''
  if (!raw || raw === appliedRouteTagQuery) return false
  appliedRouteTagQuery = raw
  const ids = galleryTagIDsFromQuery(raw)
  if (!ids.length) return false
  gallerySearch.value = { ...createGallerySearchState('tags'), tagIds: ids }
  void router.replace({ name: 'gallery' })
  return true
}
let restoring = false
let alive = true
let disposeMenu: (() => void) | undefined
let touchedCard: HTMLElement | null = null
let activeImage = ''
let menuVersion = 0
const gesture = createLongPress((x, y) => {
  const item = items.value.find(item => item.business_id === touchedCard?.dataset.inspirationCard)
  if (item && touchedCard) showImageMenu(item, touchedCard, x, y)
})

/** 菜单动作在页面外浮层执行，清除长按遗留的点击抑制，避免回到图库后的第一次点击被吞。 */
function releaseLongPressClick(): void { gesture.consumeClick() }

/** 项目标题为空时使用现有本地化占位，菜单行不展示内部 UUID。 */
function menuProject(project: Pick<ProjectSummary, 'business_id' | 'title'>): GalleryMenuProject {
  return { business_id: project.business_id, title: project.title || t('projects.editorTitlePlaceholder') }
}

/** 分页读取当前用户全部策划；页数设上限，避免异常总数造成无限请求。 */
async function loadAllProjects(): Promise<ProjectSummary[]> {
  const collected: ProjectSummary[] = []
  for (let pageNumber = 1; pageNumber <= 20; pageNumber += 1) {
    const result = await api.projects(pageNumber, 100)
    collected.push(...result.items)
    if (!result.items.length || collected.length >= result.total) break
  }
  return Array.from(new Map(collected.map(project => [project.business_id, project])).values())
}

/** 分页读取该图片已引用的全部策划，保持服务端更新时间顺序。 */
async function loadAllInspirationProjects(id: string): Promise<InspirationProjectSummary[]> {
  const collected: InspirationProjectSummary[] = []
  for (let pageNumber = 1; pageNumber <= 20; pageNumber += 1) {
    const result = await api.inspirationProjects(id, pageNumber)
    collected.push(...result.items)
    if (!result.items.length || collected.length >= result.total) break
  }
  return Array.from(new Map(collected.map(project => [project.business_id, project])).values())
}

/** 把当前图片正文节点加入目标策划；冲突时重新读取一次修订号再保存。 */
async function addImageToProject(image: InspirationRecord, project: ProjectSummary): Promise<void> {
  releaseLongPressClick()
  const scope = scopeKey()
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await api.project(project.business_id)
      const appended = appendInspirationToProject(current.document, image.business_id)
      if (!appended.added) {
        if (scope === scopeKey()) ElMessage.info(t('contextMenu.imageAlreadyInProject', { project: current.title || project.title }))
        return
      }
      try {
        await api.saveProject(current.business_id, {
          title: current.title,
          cover_emoji: current.cover_emoji,
          cover_image_key: current.cover_image_key,
          cover_file_name: current.cover_file_name,
          document_schema_version: current.document_schema_version,
          document: appended.document,
          revision: current.revision,
        })
        if (scope === scopeKey()) ElMessage.success(t('contextMenu.imageAddedToProject', { project: current.title || project.title }))
        return
      } catch (error) {
        if (attempt === 0 && error instanceof ApiError && error.status === 409) continue
        throw error
      }
    }
  } catch {
    if (scope === scopeKey()) ElMessage.error(t('contextMenu.addToProjectFailed'))
  }
}

/** 已关联策划按原图库来源保存快照，返回后可恢复同一菜单和滚动位置。 */
function openRelated(projectID: string, x: number, y: number) {
  releaseLongPressClick()
  const key = crypto.randomUUID()
  history.replaceState({ ...history.state, galleryReturnKey: key }, '')
  saveGallerySnapshot({
    scope: scopeKey(), key, position: history.state.position, x, y,
    search: searchQuery.value, tags: [...selectedTagIDs.value], match: tagMatch.value, sort: sort.value,
    searchKind: gallerySearch.value.kind, searchColor: gallerySearch.value.color, tagSource: gallerySearch.value.tagSource,
    peopleMode: gallerySearch.value.peopleMode, peopleMin: gallerySearch.value.peopleMin, peopleMax: gallerySearch.value.peopleMax,
    filters: JSON.parse(JSON.stringify(libraryFilters.value)), items: [...items.value], page: page.value, total: total.value,
    calendarMonth: calendarMonth.value,
    scroll: window.scrollY, imageID: activeImage, menuPage: 0, menuScroll: menuState.value?.scroll ?? 0,
    zoom: contentZoom.value!.snapshot(),
  })
  void router.push({ path: `/projects/${projectID}`, query: { from: 'gallery', returnKey: key } })
}

/**
 * 图片长按和右键共用同一菜单。
 *
 * 管理和添加立即出现；添加目标与已关联策划并行读取，迟到响应只有在菜单代次、
 * 会话范围和当前菜单 ID 都匹配时才能更新，避免把旧图片项目写到新菜单。
 */
async function showImageMenu(item: InspirationRecord, card: HTMLElement, x: number, y: number, scroll = 0) {
  // 管理模式使用点击勾选；长按、右键和快照恢复都不能再叠加单图菜单。
  if (manageMode.value) return
  activeImage = item.business_id
  const version = ++menuVersion
  const scope = scopeKey()
  const initial = createGalleryImageMenu({
    batchLabel: t('contextMenu.batchImage'),
    batch: () => beginManagement(item),
    addLabel: t('contextMenu.addToProject'),
    addProjects: [],
    addStatus: t('common.loading'),
    addDisabled: true,
    onAdd: () => {},
    downloadLabel: t('contextMenu.download'),
    onDownload: () => downloadSingleImage(item),
    deleteLabel: t('gallery.management.delete'),
    onDelete: () => deleteSingleImage(item),
    relatedProjects: [],
    relatedStatus: t('common.loading'),
    onOpenRelated: () => {},
  })
  const id = openMenu(x, y, initial, card, scroll)
  const [relatedResult, projectsResult] = await Promise.allSettled([
    loadAllInspirationProjects(item.business_id),
    loadAllProjects(),
  ])
  if (version !== menuVersion || scope !== scopeKey() || menuState.value?.id !== id) return
  const related = relatedResult.status === 'fulfilled' ? relatedResult.value : []
  const relatedIDs = new Set(related.map(project => project.business_id))
  const available = projectsResult.status === 'fulfilled'
    ? projectsResult.value.filter(project => !relatedIDs.has(project.business_id))
    : []
  const entries = createGalleryImageMenu({
    batchLabel: t('contextMenu.batchImage'),
    batch: () => beginManagement(item),
    addLabel: t('contextMenu.addToProject'),
    addProjects: available.map(menuProject),
    addStatus: projectsResult.status === 'rejected'
      ? t('contextMenu.projectListFailed')
      : available.length ? undefined : t('contextMenu.noProjectsToAdd'),
    onAdd: project => {
      const target = projectsResult.status === 'fulfilled' ? projectsResult.value.find(item => item.business_id === project.business_id) : undefined
      if (target) return addImageToProject(item, target)
    },
    downloadLabel: t('contextMenu.download'),
    onDownload: () => downloadSingleImage(item),
    deleteLabel: t('gallery.management.delete'),
    onDelete: () => deleteSingleImage(item),
    relatedProjects: related.map(menuProject),
    relatedStatus: relatedResult.status === 'rejected' ? t('contextMenu.relatedProjectsFailed') : undefined,
    onOpenRelated: project => openRelated(project.business_id, x, y),
  })
  updateMenu(id, entries, menuState.value?.scroll ?? scroll)
}

/** 从长按菜单进入批量管理并默认选中当前图片。 */
function beginManagement(item: InspirationRecord): void {
  releaseLongPressClick()
  manageMode.value = true
  selectedImageIDs.value = [item.business_id]
}

function exitManagement(): void {
  if (managementBusy.value) return
  manageMode.value = false
  selectedImageIDs.value = []
  batchProjectPickerOpen.value = false
  batchProjects.value = []
}

function toggleManagedImage(id: string): void {
  if (managementBusy.value) return
  selectedImageIDs.value = selectedImageIDs.value.includes(id)
    ? selectedImageIDs.value.filter(value => value !== id)
    : [...selectedImageIDs.value, id]
}

/** 网络下载失败只用于批量保存内部汇总；界面展示稳定分类，不泄露服务端正文。 */
function managedImageDownloadFailure(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.code === 'network') return t('common.errors.network')
    if (cause.code === 'unauthorized') return t('common.errors.unauthorized')
    if (cause.code === 'not_found') return t('common.errors.not_found')
    return t('gallery.management.imageDownloadFailed', { status: cause.status })
  }
  return t('gallery.management.imageSaveFailed')
}

/**
 * 读取一张原图并交给平台保存；单张下载与批量下载共用相同的文件命名和失败分类。
 * 单张下载在 Android 使用 Activity 交接，最终结果由原生 Toast 反馈，避免同步回调迟到误报。
 */
async function saveInspirationImage(item: InspirationRecord, handoffOnAndroid = false): Promise<{ saved: boolean; accepted?: boolean; reason?: string }> {
  let blob: Blob
  try {
    blob = await api.download(item.image_key)
  } catch (cause) {
    return { saved: false, reason: managedImageDownloadFailure(cause) }
  }
  const format = originalExportFormat(blob, item.file_name)
  const stem = item.file_name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'image'
  const name = `${stem}-${item.business_id.slice(0, 6)}.${format.extension}`
  try {
    const result = await exportFile(blob.slice(0, blob.size, format.mime), name, {
      suppressSuccessMessage: true,
      suppressFailureMessage: true,
      androidImageHandoff: handoffOnAndroid,
    })
    if (result === 'accepted') return { saved: true, accepted: true }
    return result === 'saved'
      ? { saved: true }
      : { saved: false, reason: t('gallery.management.imageSaveCancelled') }
  } catch (cause) {
    return {
      saved: false,
      reason: cause instanceof FileExportError
        ? t(imageSaveFailureReasonKey(cause.platformReason))
        : t('gallery.management.imageSaveFailed'),
    }
  }
}

/** 长按菜单单张下载：不进入批量管理，沿用平台的相册保存或文件下载流程。 */
async function downloadSingleImage(item: InspirationRecord): Promise<void> {
  if (managementBusy.value) return
  releaseLongPressClick()
  managementBusy.value = true
  try {
    const result = await saveInspirationImage(item, true)
    // Activity 交接模式由原生 Toast 报告最终写入结果，Web 不提前声称成功或失败。
    if (result.accepted) return
    if (result.saved) {
      ElMessage.success(t('gallery.management.saved', { count: 1 }))
      return
    }
    ElMessage.error({ message: t('gallery.management.saveFailed', { reasons: result.reason || t('gallery.management.imageSaveFailed') }), duration: 8_000, showClose: true })
  } finally {
    managementBusy.value = false
  }
}

/**
 * 逐张读取并交给平台导出，Android 图片会直接写入相册，不再生成触发系统文件面板的 ZIP。
 * 所有文件按顺序处理，避免多张大图同时占用内存；全部成功后关闭管理栏并回到普通列表。
 */
async function downloadManagedImages(): Promise<void> {
  if (!selectedImages.value.length || managementBusy.value) return
  managementBusy.value = true
  const targets = [...selectedImages.value]
  const failures: { id: string; reason: string }[] = []
  let saved = 0
  try {
    for (const item of targets) {
      const result = await saveInspirationImage(item)
      if (result.saved) saved += 1
      else failures.push({ id: item.business_id, reason: result.reason || t('gallery.management.imageSaveFailed') })
    }

    if (!failures.length) {
      managementBusy.value = false
      exitManagement()
      ElMessage.success(t('gallery.management.saved', { count: saved }))
      return
    }

    selectedImageIDs.value = failures.map(item => item.id)
    const reasons = [...new Set(failures.map(item => item.reason))].join(locale.value.startsWith('zh') ? '；' : '; ')
    if (saved) ElMessage.warning({ message: t('gallery.management.savePartial', { saved, failed: failures.length, reasons }), duration: 8_000, showClose: true })
    else ElMessage.error({ message: t('gallery.management.saveFailed', { reasons }), duration: 8_000, showClose: true })
  } finally {
    managementBusy.value = false
  }
}

/** 读取全部策划后打开批量添加选择框。 */
async function openManagementProjectPicker(): Promise<void> {
  if (!selectedImages.value.length || managementBusy.value) return
  batchProjectPickerOpen.value = true
  batchProjectsLoading.value = true
  batchProjects.value = []
  try {
    batchProjects.value = await loadAllProjects()
  } catch {
    ElMessage.error(t('gallery.management.projectPickerFailed'))
  } finally {
    batchProjectsLoading.value = false
  }
}

/** 将全部选中图片原子写入同一策划文档，冲突时重新读取修订号再试一次。 */
async function addManagedImagesToProject(project: ProjectSummary): Promise<void> {
  if (!selectedImages.value.length || managementBusy.value) return
  managementBusy.value = true
  batchProjectPickerOpen.value = false
  const ids = selectedImages.value.map(item => item.business_id)
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await api.project(project.business_id)
      let document = current.document
      let added = 0
      for (const id of ids) {
        const appended = appendInspirationToProject(document, id)
        document = appended.document
        if (appended.added) added += 1
      }
      if (!added) {
        ElMessage.info(t('gallery.management.alreadyAdded', { project: current.title || project.title }))
        return
      }
      try {
        await api.saveProject(current.business_id, {
          title: current.title,
          cover_emoji: current.cover_emoji,
          cover_image_key: current.cover_image_key,
          cover_file_name: current.cover_file_name,
          document_schema_version: current.document_schema_version,
          document,
          revision: current.revision,
        })
        ElMessage.success(t('gallery.management.added', { project: current.title || project.title, count: added }))
        return
      } catch (cause) {
        if (attempt === 0 && cause instanceof ApiError && cause.status === 409) continue
        throw cause
      }
    }
  } catch {
    ElMessage.error(t('gallery.management.addFailed'))
  } finally {
    managementBusy.value = false
  }
}

/** 逐张删除选中图片；被策划引用或失败的图片保留选中状态供用户重试。 */
async function deleteManagedImages(): Promise<void> {
  const ids = [...selectedImageIDs.value]
  if (!ids.length || managementBusy.value) return
  try {
    await ElMessageBox.confirm(
      t('gallery.management.deleteConfirm', { count: ids.length }),
      t('gallery.management.deleteConfirmTitle'),
      { confirmButtonText: t('gallery.management.delete'), cancelButtonText: t('common.cancel'), type: 'warning' },
    )
  } catch { return }
  managementBusy.value = true
  const failed: string[] = []
  let deleted = 0
  try {
    for (const id of ids) {
      try {
        await api.deleteInspiration(id)
        deleted += 1
      } catch {
        failed.push(id)
      }
    }
    if (deleted) {
      const removed = new Set(ids.filter(id => !failed.includes(id)))
      items.value = items.value.filter(item => !removed.has(item.business_id))
      total.value = Math.max(0, total.value - deleted)
    }
    selectedImageIDs.value = failed
    if (!failed.length) {
      ElMessage.success(t('gallery.management.deleted', { count: deleted }))
      manageMode.value = false
    } else if (deleted) {
      ElMessage.warning(t('gallery.management.deletePartial', { deleted, failed: failed.length }))
    } else {
      ElMessage.error(t('gallery.management.deleteFailed'))
    }
  } finally {
    managementBusy.value = false
  }
}

/** 长按菜单单张删除：确认后从当前列表移除，删除失败保留原卡片供用户重试。 */
async function deleteSingleImage(item: InspirationRecord): Promise<void> {
  if (managementBusy.value) return
  releaseLongPressClick()
  try {
    await ElMessageBox.confirm(
      t('gallery.management.deleteSingleConfirm'),
      t('contextMenu.deleteImage'),
      { confirmButtonText: t('gallery.management.delete'), cancelButtonText: t('common.cancel'), type: 'warning' },
    )
  } catch { return }
  managementBusy.value = true
  try {
    await api.deleteInspiration(item.business_id)
    items.value = items.value.filter(candidate => candidate.business_id !== item.business_id)
    total.value = Math.max(0, total.value - 1)
    ElMessage.success(t('gallery.management.deleted', { count: 1 }))
  } catch {
    ElMessage.error(t('contextMenu.imageDeleteFailed'))
  } finally {
    managementBusy.value = false
  }
}

function touchStart(event: TouchEvent) {
  galleryTouchStart(event)
  if (manageMode.value) { gesture.cancel(); return }
  if (event.touches.length !== 1) { gesture.cancel(); return }
  touchedCard = (event.target as Element).closest<HTMLElement>('[data-inspiration-card]')
  const touch = event.touches[0]
  if (touchedCard && touch) gesture.start(touch.clientX, touch.clientY)
}
function touchMove(event: TouchEvent) {
  galleryTouchMove(event)
  const touch = event.touches[0]
  if (event.touches.length !== 1 || !touch) gesture.cancel()
  else gesture.move(touch.clientX, touch.clientY)
}
function interceptClick(event: MouseEvent) { if (gesture.consumeClick()) { event.preventDefault(); event.stopPropagation() } }

const openingID = ref('')
let openVersion = 0
let galleryZoomTransitionPending = false
/** 20/30/40 列（兼容旧 35 列）点击时跳到 5 列，把点击图片放到可见网格中心的第三列、中间行。 */
async function zoomOutAroundImage(item: InspirationRecord, targetColumns: number) {
  if (galleryZoomTransitionPending) return
  galleryZoomTransitionPending = true
  try {
    const sourceCard = galleryRoot.value?.querySelector<HTMLElement>(`[data-inspiration-card="${item.business_id}"]`)
    const sourceFrame = sourceCard?.querySelector<HTMLElement>('.gallery-image-frame')
    const sourceImage = sourceFrame?.querySelector<HTMLImageElement>('.thumbnail-image')
    const sourceRect = sourceFrame?.getBoundingClientRect()
    const sourceSrc = sourceImage?.currentSrc || sourceImage?.src || ''
    clearGalleryFocus()
    // 列数切换不再让 TransitionGroup 为全部卡片逐一测量并启动 FLIP；只保留目标图片的轻量缩放入场。
    galleryRoot.value?.querySelector('.inspiration-grid')?.classList.add('is-focus-jump')
    gridColumns.value = targetColumns
    gridZoom.value = gridBaseColumns / targetColumns
    focusedImageID.value = item.business_id
    await nextTick()
    const itemID = item.business_id
    // 同一帧内直接定位到目标行，随后由目标卡片的 GPU 缩放入场完成视觉过渡，避免长距离滚动抖动。
    await alignGalleryFocusRow(itemID, targetColumns, 'instant')
    if (sourceRect && sourceSrc && focusedImageID.value === itemID && gridColumns.value === targetColumns) {
      startGalleryFocusGhost(itemID, sourceRect, sourceSrc)
    }
  } finally {
    galleryZoomTransitionPending = false
    // 过渡期间暂停滚动定位条与分页探测，结束后补一次状态刷新与自动翻页检查。
    updateGridNavigation()
    // 先让目标图片的 260ms 英雄过渡完成，再允许分页追加改变总行数，避免追加打断飞行过程。
    window.setTimeout(() => { void maybeLoadMore() }, 280)
  }
}
/**
 * 将当前焦点图片所在行对齐到视口中线。
 *
 * 目标行上下边界由整行卡片共同决定；若页面可滚动范围不足，只补足最小留白。
 * 使用不含 FLIP transform 的文档布局坐标，因此可在动画进行中立即计算最终行中心并开始平滑滚动。
 *
 * @returns 本次要滚动到的文档位置；焦点已失效或目标不存在时返回 null
 */
async function alignGalleryFocusRow(itemID: string, targetColumns: number, behavior: 'instant' | 'smooth' = 'instant'): Promise<number | null> {
  const version = ++galleryFocusScrollVersion
  // 动画或等待期间用户可能继续缩放、换筛选或发起新跳转；过期定位不得覆盖当前界面。
  if (gridColumns.value !== targetColumns || focusedImageID.value !== itemID) return null
  const card = galleryRoot.value?.querySelector<HTMLElement>(`[data-inspiration-card="${itemID}"]`)
  const grid = card?.closest<HTMLElement>('.inspiration-grid')
  if (!card?.isConnected || !grid) return null
  /** 将元素布局位置累加到文档坐标；offsetTop/offsetHeight 不受 FLIP 的 transform 影响。 */
  const layoutTop = (element: HTMLElement): number => {
    let top = 0
    let current: HTMLElement | null = element
    while (current) {
      top += current.offsetTop
      current = current.offsetParent as HTMLElement | null
    }
    return top
  }
  /** 读取目标行在文档中的上下边界；行内卡片数量固定为 targetColumns。 */
  const measureTargetRow = () => {
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > .inspiration-card'))
    const targetIndex = cards.indexOf(card)
    if (targetIndex < 0) return null
    const rowStart = Math.floor(targetIndex / targetColumns) * targetColumns
    const rowCards = cards.slice(rowStart, rowStart + targetColumns)
    return {
      top: Math.min(...rowCards.map(row => layoutTop(row))),
      bottom: Math.max(...rowCards.map(row => layoutTop(row) + row.offsetHeight)),
    }
  }
  if (focusSpacerTop.value || focusSpacerBottom.value) {
    // 先清除上一轮留白，避免追加分页后沿用已经不需要的滚动空间。
    focusSpacerTop.value = 0
    focusSpacerBottom.value = 0
    await nextTick()
    if (version !== galleryFocusScrollVersion || gridColumns.value !== targetColumns || focusedImageID.value !== itemID || !card.isConnected) return null
  }
  let row = measureTargetRow()
  if (!row) return null
  // 目标图片已被 galleryFocusRowOrder 放到中间行第三列；先算目标行中心到达视口中线所需滚动量。
  const neededScroll = (row.top + row.bottom) / 2 - window.innerHeight / 2
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
  let paddingChanged = false
  if (neededScroll < 0) {
    // 目标行靠近列表顶端且页面无法上滚时，在网格上方补足最小留白，保证仍可对齐中线。
    focusSpacerTop.value = Math.ceil(-neededScroll)
    paddingChanged = true
  } else if (neededScroll > maxScroll) {
    // 只加载首屏时页面可能没有可滚动高度；仅在底部补足差值，不改变卡片尺寸或列数。
    focusSpacerBottom.value = Math.ceil(neededScroll - maxScroll)
    paddingChanged = true
  }
  if (paddingChanged) {
    await nextTick()
    if (version !== galleryFocusScrollVersion || gridColumns.value !== targetColumns || focusedImageID.value !== itemID || !card.isConnected) return null
    // 补留白可能触发浏览器滚动锚定，重新读取行位置后再计算最终滚动量。
    row = measureTargetRow()
    if (!row) return null
  }
  const top = Math.max(0, (row.top + row.bottom) / 2 - window.innerHeight / 2)
  window.scrollTo({ top, behavior })
  return top
}
/** 判断用户是否要求减少动态效果；启用时保留立即对齐，不启动平滑滚动。 */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
/**
 * 等待平滑滚动到达预定位置；焦点状态失效或超时后由调用方决定是否做最终对齐。
 * 连续两帧到达目标才视为稳定，避免把缓动尾段当作完成。
 */
async function waitForGalleryFocusScroll(targetTop: number, itemID: string, targetColumns: number, timeout = 1400) {
  const started = performance.now()
  let stableFrames = 0
  while (performance.now() - started < timeout) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (focusedImageID.value !== itemID || gridColumns.value !== targetColumns) return
    if (Math.abs(window.scrollY - targetTop) <= 1.5) {
      stableFrames += 1
      if (stableFrames >= 2) return
    } else {
      stableFrames = 0
    }
  }
}
/**
 * 用固定定位的缩略图克隆完成“被点击图片飞到中心”的英雄过渡。
 *
 * 仅动画一个节点的 transform/opacity，不触发布局，也不为整张网格启动 FLIP；
 * 真实目标卡片先隐藏，克隆到达中心后移除并恢复真实卡片显示。
 */
function startGalleryFocusGhost(itemID: string, sourceRect: DOMRect, sourceSrc: string): void {
  cancelGalleryFocusGhost()
  if (prefersReducedMotion()) return
  const card = galleryRoot.value?.querySelector<HTMLElement>(`[data-inspiration-card="${itemID}"]`)
  const targetFrame = card?.querySelector<HTMLElement>('.gallery-image-frame')
  if (!card || !targetFrame) return
  const targetRect = targetFrame.getBoundingClientRect()
  if (sourceRect.width <= 0 || sourceRect.height <= 0 || targetRect.width <= 0 || targetRect.height <= 0) return
  focusGhostID.value = itemID
  card.classList.add('is-focus-ghost-source')
  const ghost = document.createElement('div')
  ghost.className = 'gallery-focus-ghost'
  ghost.style.cssText = [
    'position:fixed', 'z-index:4000', 'pointer-events:none', 'overflow:hidden', 'transform-origin:0 0',
    `left:${targetRect.left}px`, `top:${targetRect.top}px`, `width:${targetRect.width}px`, `height:${targetRect.height}px`,
    `border-radius:${getComputedStyle(targetFrame).borderRadius}`, 'background:var(--surface-muted)',
    'box-shadow:0 10px 28px rgb(0 0 0 / 18%)', 'will-change:transform,opacity',
  ].join(';')
  const image = document.createElement('img')
  image.src = sourceSrc
  image.alt = ''
  image.draggable = false
  image.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;user-select:none'
  ghost.appendChild(image)
  document.body.appendChild(ghost)
  const offsetX = sourceRect.left - targetRect.left
  const offsetY = sourceRect.top - targetRect.top
  const scaleX = sourceRect.width / targetRect.width
  const scaleY = sourceRect.height / targetRect.height
  const animation = ghost.animate([
    { transform: `translate(${offsetX}px,${offsetY}px) scale(${scaleX},${scaleY})`, opacity: .9 },
    { transform: 'translate(0,0) scale(1,1)', opacity: 1 },
  ], { duration: 260, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'both' })
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (animation.playState !== 'finished') animation.cancel()
    ghost.remove()
    card.classList.remove('is-focus-ghost-source')
    if (focusGhostID.value === itemID) focusGhostID.value = ''
    if (focusGhostCleanup === cleanup) focusGhostCleanup = undefined
  }
  focusGhostCleanup = cleanup
  animation.finished.then(() => { if (focusGhostCleanup === cleanup) cleanup() }).catch(() => {})
}
/**
 * 焦点状态下分页追加会改变五列网格的总行数，延后一帧并等 FLIP 动画结束后重新计算中间行与对齐位置。
 * 延时期间的再次追加会使旧版本失效，只保留最后一次布局结果，避免多次滚动争用。
 */
function scheduleGalleryFocusRecenter() {
  cancelGalleryFocusGhost()
  const itemID = focusedImageID.value
  const targetColumns = gridColumns.value
  if (!itemID || !active.value || targetColumns !== DEFAULT_GALLERY_COLUMNS) return
  const version = ++focusRecenterVersion
  if (focusRecenterTimer !== undefined) window.clearTimeout(focusRecenterTimer)
  focusRecenterTimer = window.setTimeout(() => {
    focusRecenterTimer = undefined
    void (async () => {
      focusSpacerTop.value = 0
      focusSpacerBottom.value = 0
      await nextTick()
      await new Promise<void>(resolve => window.setTimeout(resolve, 300))
      if (version !== focusRecenterVersion || focusedImageID.value !== itemID || gridColumns.value !== targetColumns) return
      if (prefersReducedMotion()) {
        await alignGalleryFocusRow(itemID, targetColumns, 'instant')
        return
      }
      const targetTop = await alignGalleryFocusRow(itemID, targetColumns, 'smooth')
      if (targetTop === null || version !== focusRecenterVersion) return
      await waitForGalleryFocusScroll(targetTop, itemID, targetColumns)
      if (version !== focusRecenterVersion || focusedImageID.value !== itemID || gridColumns.value !== targetColumns) return
      await alignGalleryFocusRow(itemID, targetColumns, 'instant')
    })()
  }, 0)
}
/** 1/2/3/4/5/10 列点击直接打开预览；20/30/40 列先跳到 5 列并居中；管理模式继续勾选。 */
function handleGalleryImageClick(event: MouseEvent, item: InspirationRecord) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (manageMode.value) {
    event.preventDefault()
    toggleManagedImage(item.business_id)
    return
  }
  const targetColumns = galleryClickZoomTarget(gridColumns.value)
  if (targetColumns !== null) {
    event.preventDefault()
    void zoomOutAroundImage(item, targetColumns)
    return
  }
  void openDetail(event, item)
}
/** 点击只复用列表已发起的后台任务，不创建详情接口、下载或解码任务；未完成时等待同一 promise。 */
async function openDetail(event: MouseEvent, item: InspirationRecord) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  if (openingID.value === item.business_id) return
  const marker = event.currentTarget as HTMLElement
  const version = ++openVersion, scope = scopeKey()
  openingID.value = item.business_id
  try {
    const pending = inspirationDetails.peek(inspirationDetailKey(item)) ?? preloadInspirationDetail(item)
    const prepared = await pending
    if (version !== openVersion || !active.value || !alive || scope !== scopeKey() || !marker.isConnected) return
    prepareListImage(marker, prepared.image)
    capturePreparedOrigin(marker)
    prepareDetailRecord(prepared.record)
    // 每次从图库打开详情都重新绑定来源序列；列表仍在加载/防抖中时宁可不启用滑动，避免使用过期顺序。
    clearGalleryDetailSequence()
    let detailToken = ''
    if (!loading.value && !restoring && searchTimer === undefined && appliedRequest && items.value.length) {
      detailToken = crypto.randomUUID()
      saveGalleryDetailSequence({
        token: detailToken, scope, ids: items.value.map(record => record.business_id), records: [...items.value],
        currentId: item.business_id, total: total.value, page: page.value, pageSize,
        request: JSON.parse(JSON.stringify(appliedRequest)) as ReturnType<typeof inspirationRequestOptions>,
      })
    }
    await router.push(detailToken ? { path: `/inspirations/${item.business_id}`, state: { galleryDetailKey: detailToken } } : `/inspirations/${item.business_id}`)
  } catch (cause) {
    if (version === openVersion && active.value && scope === scopeKey()) error.value = errorText(cause)
  } finally {
    if (version === openVersion) openingID.value = ''
  }
}
const items = ref<InspirationRecord[]>([])
const manageMode = ref(false)
const selectedImageIDs = ref<string[]>([])
const managementBusy = ref(false)
const batchProjectPickerOpen = ref(false)
const batchProjects = ref<ProjectSummary[]>([])
const batchProjectsLoading = ref(false)
const tags = ref<TagRecord[]>([])
const gallerySearch = ref<GallerySearchState>(createGallerySearchState())
const searchQuery = computed({ get: () => gallerySearch.value.query, set: value => { gallerySearch.value = { ...gallerySearch.value, query: value } } })
const selectedTagIDs = computed({ get: () => gallerySearch.value.tagIds, set: value => { gallerySearch.value = { ...gallerySearch.value, tagIds: value } } })
const tagMatch = computed({ get: () => gallerySearch.value.tagMatch, set: value => { gallerySearch.value = { ...gallerySearch.value, tagMatch: value } } })
const sort = ref<Exclude<GallerySort, 'color_match'>>('created_desc')
const page = ref(1)
const total = ref(0)
const pageSize = 20
const loading = ref(false)
const loadingMore = ref(false)
const tagsLoading = ref(false)
const error = ref('')
const auth = useAuthStore()
const libraryFilters = ref<InspirationLibraryFilters>({})
const libraryRevision = ref(0)
/** 顶部日历检索的浏览月份；选中日期仍保存在 libraryFilters。 */
const calendarMonth = ref(galleryMonthOf(galleryChinaDay()))
const hasMore = computed(() => items.value.length < total.value)
/** 首屏为空时直接用一页骨架占位；加载更多时只补当前剩余页的占位，不用空白按钮等待。 */
const skeletonCount = computed(() => {
  if (!loading.value) return 0
  if (!items.value.length) return Math.min(pageSize, total.value || pageSize)
  if (!loadingMore.value) return 0
  return Math.min(pageSize, Math.max(0, total.value - items.value.length) || pageSize)
})
const selectedImages = computed(() => items.value.filter(item => selectedImageIDs.value.includes(item.business_id)))
/** 密集档展开到五列后，把被点击图片移到可呈现上下文的中间行第三列；其他情况下保持原列表顺序。 */
const displayedItems = computed(() => focusedImageID.value
  ? galleryFocusRowOrder(items.value, focusedImageID.value)
  : items.value)
const selectedImageCount = computed(() => selectedImages.value.length)
const activeFilterSummary = computed(() => galleryFilterSummary(gallerySearch.value, libraryFilters.value))
const filtersActive = computed(() => activeFilterSummary.value.active)
/** 清除/重置入口在筛选生效、图库列数离开默认五列或点击置中后都显示。 */
const resetAvailable = computed(() => filtersActive.value || gridColumns.value !== DEFAULT_GALLERY_COLUMNS || focusedImageID.value !== '')
/** 空结果文案与清除入口共用同一份筛选归纳，避免日期、搜索与项目条件并存时误报“当天无存图”。 */
const GALLERY_EMPTY_TITLE_KEYS: Record<GalleryEmptyReason, string> = {
  date: 'gallery.emptyDateTitle',
  dateRange: 'gallery.emptyDateRangeTitle',
  dateFiltered: 'gallery.emptyDateFilteredTitle',
  query: 'gallery.emptyQueryTitle',
  color: 'gallery.emptyColorTitle',
  tags: 'gallery.emptyTagsTitle',
  people: 'gallery.emptyPeopleTitle',
  project: 'gallery.emptyProjectTitle',
  filtered: 'gallery.emptyFilteredTitle',
}
const galleryFilteredEmptyTitle = computed(() => {
  const reason = galleryEmptyReason(activeFilterSummary.value)
  return reason ? t(GALLERY_EMPTY_TITLE_KEYS[reason]) : ''
})
/** 只有已选出有效色值时才启用色系相似度排序；仅打开色系页签不改变排序。 */
const colorSearchActive = computed(() => gallerySearch.value.kind === 'color' && /^#[0-9a-f]{6}$/i.test(gallerySearch.value.color))
const sortLabel = computed(() => colorSearchActive.value
  ? t('gallery.sortColorMatch')
  : t(sort.value === 'created_desc' ? 'gallery.sortNewest' : sort.value === 'created_asc' ? 'gallery.sortOldest' : 'gallery.sortEdited'))
const sortMenuOpen = ref(false)
const sortMenuRef = ref<HTMLElement | null>(null)
const sortButtonRef = ref<HTMLButtonElement | null>(null)
const sortOptions = [
  { value: 'created_desc' as const, label: 'gallery.sortNewest' },
  { value: 'created_asc' as const, label: 'gallery.sortOldest' },
  { value: 'updated_desc' as const, label: 'gallery.sortEdited' },
]
let requestVersion = 0
let searchTimer: number | undefined
let colorSearchQueued = false
let tagsVersion = 0
/** 记录最近一次失败的页码，手动重试和自动恢复都必须重拉失败的那一页，不能退回第一页。 */
const errorPage = ref(1)
let listRetryTimer: number | undefined
let listRetryAttempt = 0

function clearListRetry(): void {
  if (listRetryTimer !== undefined) {
    window.clearTimeout(listRetryTimer)
    listRetryTimer = undefined
  }
}

/** 网络或服务端瞬时故障后按退避自动重拉失败页；页面不可见或明确离线时等待恢复事件。 */
function scheduleListRetry(): void {
  if (listRetryTimer !== undefined || !active.value || document.visibilityState === 'hidden') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const delay = Math.min(30_000, 3_000 * 2 ** Math.min(listRetryAttempt, 4))
  listRetryAttempt += 1
  listRetryTimer = window.setTimeout(() => {
    listRetryTimer = undefined
    retryFailedPage()
  }, delay)
}

function retryFailedPage(): void {
  if (!active.value || loading.value || !error.value || document.visibilityState === 'hidden') return
  void loadPage(errorPage.value)
}

function retryFailedPageWhenVisible(): void {
  if (document.visibilityState === 'visible') retryFailedPage()
}

/** 保留当前分页的详情任务，筛选移除的条目释放对象地址；高清图由缩略图接近视口时再预取。 */
watch(items, records => {
  inspirationDetails.retain(new Set(records.map(inspirationDetailKey)))
}, { deep: true, immediate: true })

/** 将网络错误与列表读取错误映射为当前语言的页面提示。 */
function errorText(cause: unknown): string {
  if (cause instanceof ApiError && cause.code === 'network') return t('common.errors.network')
  return t('gallery.loadError')
}

/** 按后端分页读取列表；刷新首屏替换结果，继续翻页时追加结果。 */
async function loadPage(nextPage = 1) {
  clearListRetry()
  // 重新筛选、排序或刷新首屏后，旧的置中行不再对应当前结果，回到真实列表顺序。
  if (nextPage === 1) clearGalleryFocus()
  const version = ++requestVersion
  loading.value = true
  loadingMore.value = nextPage > 1
  error.value = ''
  try {
    const requestOptions = inspirationRequestOptions(gallerySearch.value, sort.value, libraryFilters.value)
    const result = await api.inspirations(nextPage, pageSize, requestOptions)
    if (version !== requestVersion) return
    items.value = nextPage === 1 ? result.items : [...items.value, ...result.items]
    page.value = result.page
    total.value = result.total
    errorPage.value = result.page
    listRetryAttempt = 0
    appliedRequest = JSON.parse(JSON.stringify(requestOptions)) as ReturnType<typeof inspirationRequestOptions>
  } catch (cause) {
    if (version === requestVersion) {
      errorPage.value = nextPage
      error.value = errorText(cause)
      if (isTransientRequestError(cause)) scheduleListRetry()
      else listRetryAttempt = 0
    }
  }
  finally {
    if (version === requestVersion) {
      loading.value = false
      loadingMore.value = false
      if (colorSearchQueued) {
        colorSearchQueued = false
        void loadPage(1)
      }
      void nextTick(() => maybeLoadMore())
    }
  }
}

/** 无限滚动：接近已加载结果末尾时自动取下一页，不再让用户点击“加载更多”。 */
function maybeLoadMore(): void {
  if (galleryZoomTransitionPending || !active.value || restoring || loading.value || error.value || !hasMore.value) return
  const sentinel = loadMoreSentinel.value
  if (!sentinel) return
  if (sentinel.getBoundingClientRect().top <= window.innerHeight + 600) void loadPage(page.value + 1)
}

/** 焦点状态下分页追加会改变五列网格的总行数，需要重新确定中间行并把目标行对齐回视口中线。 */
watch(() => items.value.length, () => {
  if (focusedImageID.value && gridColumns.value === DEFAULT_GALLERY_COLUMNS) scheduleGalleryFocusRecenter()
})

/** 标签获取失败不影响图库浏览；筛选请求始终由后端分页执行。 */
async function loadTags() {
  const version = ++tagsVersion
  tagsLoading.value = true
  try {
    const collected: TagRecord[] = []
    let nextPage = 1
    while (version === tagsVersion) {
      const result = await api.tags(nextPage, 100)
      collected.push(...result.items)
      if (!result.items.length || collected.length >= result.total) break
      nextPage += 1
    }
    if (version === tagsVersion) tags.value = Array.from(new Map(collected.map(tag => [tag.business_id, tag])).values())
  }
  catch { if(version === tagsVersion) tags.value = [] }
  finally { if(version === tagsVersion) tagsLoading.value = false }
}

/** 筛选条件变化后短暂合并连续输入，并从第一页重新查询。 */
watch([gallerySearch, sort, libraryFilters], () => {
  if (restoring || !active.value) return
  if (manageMode.value) exitManagement()
  if (gallerySearch.value.kind === 'color') {
    // 色环拖动期间按固定间隔刷新，未完成请求时只保留最新颜色，避免请求堆积。
    if (searchTimer !== undefined) return
    searchTimer = window.setTimeout(() => {
      searchTimer = undefined
      if (loading.value) colorSearchQueued = true
      else void loadPage(1)
    }, 160)
    return
  }
  colorSearchQueued = false
  // 与色系共用同一个防抖计时器；触发后必须复位，否则随后切到色系会被误判为仍在节流而不再请求。
  if (searchTimer !== undefined) {
    window.clearTimeout(searchTimer)
    searchTimer = undefined
  }
  searchTimer = window.setTimeout(() => {
    searchTimer = undefined
    void loadPage(1)
  }, 220)
}, { deep: true })

/** 色系搜索固定按距离排序，或列表清空时关闭自绘排序菜单，避免禁用/悬空。 */
watch(colorSearchActive, active => { if (active) sortMenuOpen.value = false })
watch(() => items.value.length, length => { if (!length) sortMenuOpen.value = false })

/** 清空检索条件后恢复默认收藏时间倒序，并把图库缩放恢复到一行五张。 */
function resetFilters() {
  libraryFilters.value = {}
  gallerySearch.value = createGallerySearchState()
  sort.value = 'created_desc'
  gridColumns.value = DEFAULT_GALLERY_COLUMNS
  gridZoom.value = 1
  clearGalleryFocus()
}

let searchResultScrollTimer: number | undefined
let searchResultScrollFrame: number | undefined
let searchResultScrollUntil = 0
let searchInputFocused = false
let galleryKeyboardFrame: number | undefined
let galleryKeyboardBaseline = 0

/** 搜索结果区节点：有图时取网格，空结果时取空态，保证实时结果滚动后仍有明确落点。 */
function searchResultTarget(): HTMLElement | undefined {
  return galleryRoot.value?.querySelector<HTMLElement>('.inspiration-grid, .gallery-empty') ?? undefined
}

/** 把实时搜索结果区滚到视口顶部；输入法弹出后搜索栏上移，结果不能被日历和筛选区挡在下方。 */
function scrollSearchResultsToTop(): void {
  if (searchResultScrollFrame !== undefined) cancelAnimationFrame(searchResultScrollFrame)
  searchResultScrollFrame = requestAnimationFrame(() => {
    searchResultScrollFrame = undefined
    const target = searchResultTarget()
    if (!target) return
    // 直接滚到目标文档坐标，绕过 html 的 scroll-padding-top，避免顶部残留被裁切的结果统计行。
    const top = target.getBoundingClientRect().top + window.scrollY
    window.scrollTo({ top, behavior: 'smooth' })
  })
}

/**
 * 按可视视口计算输入法遮挡高度并写入 CSS 变量。
 * 兼容两类手机：可视视口单独缩放、或 Android 壳把布局视口整体缩减；
 * 搜索输入聚焦时，导航底栏隐藏，搜索框与加号分别停在输入法上方 18px / 10px，并保持中心对齐。
 */
function updateGalleryKeyboardViewport(): void {
  if (galleryKeyboardFrame !== undefined) cancelAnimationFrame(galleryKeyboardFrame)
  galleryKeyboardFrame = requestAnimationFrame(() => {
    galleryKeyboardFrame = undefined
    const innerHeight = window.innerHeight
    const inset = galleryKeyboardInset(innerHeight, window.visualViewport)
    const keyboardOpen = galleryKeyboardOpen(innerHeight, inset, galleryKeyboardBaseline, searchInputFocused)
    document.documentElement.classList.toggle(GALLERY_KEYBOARD_ACTIVE_CLASS, keyboardOpen)
    document.documentElement.style.setProperty(GALLERY_KEYBOARD_BOTTOM_VAR, `${keyboardOpen ? inset : 0}px`)
    if (!searchInputFocused) galleryKeyboardBaseline = innerHeight
  })
}

/** 离开图库或组件卸载时立即恢复底栏与悬浮控件，避免输入法态残留到其他页面。 */
function clearGalleryKeyboard(): void {
  searchInputFocused = false
  if (galleryKeyboardFrame !== undefined) {
    cancelAnimationFrame(galleryKeyboardFrame)
    galleryKeyboardFrame = undefined
  }
  document.documentElement.classList.remove(GALLERY_KEYBOARD_ACTIVE_CLASS)
  document.documentElement.style.setProperty(GALLERY_KEYBOARD_BOTTOM_VAR, '0px')
}

/** 搜索框聚焦后立即滚动，并在输入法改变视口高度后再校正一次，避免键盘弹出中断滚动。 */
function handleSearchFocus(): void {
  searchInputFocused = true
  updateGalleryKeyboardViewport()
  searchResultScrollUntil = performance.now() + 1200
  window.clearTimeout(searchResultScrollTimer)
  scrollSearchResultsToTop()
  searchResultScrollTimer = window.setTimeout(() => {
    searchResultScrollTimer = undefined
    scrollSearchResultsToTop()
  }, 320)
}

function handleSearchBlur(): void {
  searchInputFocused = false
  updateGalleryKeyboardViewport()
  searchResultScrollUntil = 0
  if (searchResultScrollTimer !== undefined) {
    window.clearTimeout(searchResultScrollTimer)
    searchResultScrollTimer = undefined
  }
}

/** 输入法弹出或收起会触发视口尺寸变化；仅在搜索聚焦后的短窗口内保持结果区在顶部。 */
function handleSearchViewportResize(): void {
  if (performance.now() <= searchResultScrollUntil) scrollSearchResultsToTop()
}

/** 将双指距离吸附到有限列数档位，并短暂显示位置滑块反馈缩放手势。 */
function changeGridZoom(next: number) {
  const nextZoom = Math.max(.05, Math.min(4, next))
  // 手动缩放会改变行的组成，取消上一轮点击形成的临时置中顺序。
  clearGalleryFocus()
  gridZoom.value = nextZoom
  gridColumns.value = nearestGalleryColumnCount(gridBaseColumns / nextZoom)
  gridNavVisible.value = true
  window.clearTimeout(gridNavFrame);
  gridNavFrame = window.setTimeout(() => { gridNavVisible.value = false }, 1400)
}
/** 计算图库两指间距，用于保持相对缩放比例。 */
function distanceBetweenTouches(event: TouchEvent) {
  const a = event.touches[0], b = event.touches[1]
  return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0
}
/** 只在图片网格内启动双指缩放，不干扰筛选控件和普通页面手势。 */
function galleryTouchStart(event: TouchEvent) {
  if (event.touches.length === 2) {
    const target = event.target as Element
    if (!target.closest('.inspiration-grid')) return
    gridPinching.value = true
    gridTouchDistance = distanceBetweenTouches(event); gridTouchZoom = gridZoom.value
  }
}
/** 缩放时阻止浏览器页面缩放，并按比例更新卡片列数。 */
function galleryTouchMove(event: TouchEvent) {
  if (event.touches.length !== 2 || !gridTouchDistance || !(event.target as Element).closest('.inspiration-grid')) return
  event.preventDefault()
  changeGridZoom(gridTouchZoom * distanceBetweenTouches(event) / gridTouchDistance)
}
/** 所有手指离开后结束本次网格缩放。 */
function galleryTouchEnd(event: TouchEvent) { if (!event.touches.length) { gridTouchDistance = 0; gridPinching.value = false } }
/** 依据页面相对视口的位置更新右侧快速定位滑块。 */
function updateGridNavigation() {
  // 平滑缩放滚动期间跳过定位条的布局读取，避免每个滚动事件强制重排整个密集网格。
  if (galleryZoomTransitionPending) return
  const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
  setGridNavigationPosition(window.scrollY / max)
}
/** 屏幕旋转或窗口尺寸变化后，以当前平台默认列数重新计算网格。 */
function resizeGrid() { gridBaseColumns = DEFAULT_GALLERY_COLUMNS; gridColumns.value = nearestGalleryColumnCount(gridBaseColumns / gridZoom.value) }
/** 同步列表整体滚动比例和滑块像素位置，拖动与手动滚动使用同一位置计算。 */
function setGridNavigationPosition(ratio: number) {
  gridNavTop.value = Math.max(0, Math.min(1, ratio))
  const track = gridNavTrack.value
  if (track) gridNavThumbTop.value = gridNavTop.value * Math.max(0, track.clientHeight - (gridNavThumb.value?.clientHeight ?? 18))
}
/** 将右侧导航轨道上的点击或拖动位置映射为图库垂直滚动位置。 */
function seekGridPosition(event: PointerEvent) {
  const track = event.currentTarget as HTMLElement
  const bounds = track.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))
  setGridNavigationPosition(ratio)
  seekGalleryEdge(ratio)
}
/** 跳转到图库内容范围内的相对位置。 */
function seekGalleryEdge(ratio: number) { window.scrollTo({ top: ratio * Math.max(0, document.documentElement.scrollHeight - window.innerHeight), behavior: 'instant' as ScrollBehavior }) }
function startGridNavigation(event: PointerEvent) {
  gridNavDragging.value = true; gridNavVisible.value = true
  window.clearTimeout(gridNavFrame);
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  seekGridPosition(event)
}
function moveGridNavigation(event: PointerEvent) { if (gridNavDragging.value) seekGridPosition(event) }
function endGridNavigation() {
  if (!gridNavDragging.value) return
  gridNavDragging.value = false
  setGridNavigationPosition(gridNavTop.value)
  window.clearTimeout(gridNavFrame)
  gridNavFrame = window.setTimeout(() => { gridNavVisible.value = false }, 1400)
}

/** 色系搜索固定按距离排序，其余条件允许用户选择收藏或编辑时间。 */
function setSort(value: string) {
  if (value === 'created_desc' || value === 'created_asc' || value === 'updated_desc') sort.value = value
}

function sortOptionButtons(): HTMLElement[] {
  return Array.from(sortMenuRef.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
}

/** 排序菜单直接锚定在排序按钮下方、覆盖在图片网格之上；打开后聚焦当前排序项，支持上下方向键。 */
function focusSortOption(delta = 0, edge?: 'first' | 'last'): void {
  const buttons = sortOptionButtons()
  if (!buttons.length) return
  if (edge) {
    buttons[edge === 'first' ? 0 : buttons.length - 1]?.focus({ preventScroll: true })
    return
  }
  const current = buttons.indexOf(document.activeElement as HTMLElement)
  const next = current < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (current + delta + buttons.length) % buttons.length
  buttons[next]?.focus({ preventScroll: true })
}

function openSortMenu(): void {
  if (colorSearchActive.value) return
  sortMenuOpen.value = true
  void nextTick(() => {
    const buttons = sortOptionButtons()
    const active = buttons.find(button => button.getAttribute('aria-checked') === 'true') ?? buttons[0]
    active?.focus({ preventScroll: true })
  })
}

function closeSortMenu(restoreFocus = false): void {
  if (!sortMenuOpen.value) return
  sortMenuOpen.value = false
  if (restoreFocus) void nextTick(() => sortButtonRef.value?.focus({ preventScroll: true }))
}

function toggleSortMenu(): void {
  if (sortMenuOpen.value) closeSortMenu()
  else openSortMenu()
}

function chooseSort(value: string): void {
  sortMenuOpen.value = false
  setSort(value)
  void nextTick(() => sortButtonRef.value?.focus({ preventScroll: true }))
}

/** 重试只提交当前图片任务，等待后端确认后刷新列表，防止重复点击。 */

watch(() => [auth.orgid, auth.user?.business_id, auth.sessionVersion], () => {
  clearListRetry(); listRetryAttempt = 0
  openVersion += 1; menuVersion += 1; openingID.value = ''; clearGallerySnapshot(); clearGalleryDetailSequence(); appliedRequest = null; requestVersion += 1; items.value = []; total.value = 0; libraryFilters.value = {}; gallerySearch.value = createGallerySearchState(); tags.value = []
  if (active.value && route.name === 'gallery') { void loadPage(); void loadTags() }
})

/** 只在当前页有未完成任务且页面可见时刷新，异步结果不依赖用户手动切换筛选。 */
const processingTimer = window.setInterval(() => { if (active.value && document.visibilityState === 'visible' && page.value === 1 && !loading.value && items.value.some(item => ['pending_compression','compressing','pending_analysis','analyzing'].includes(item.analysis_status || ''))) void loadPage() }, 30_000)
onMounted(async () => {
  if (galleryRoot.value) disposeMenu = registerMenu(galleryRoot.value, event => {
    if (manageMode.value) return false
    const card = (event.target as Element).closest<HTMLElement>('[data-inspiration-card]')
    const item = items.value.find(item => item.business_id === card?.dataset.inspirationCard)
    if (!item || !card) return false
    gesture.cancel(); showImageMenu(item, card, event.clientX, event.clientY); return true
  })
  resizeGrid()
  galleryKeyboardBaseline = window.innerHeight
  window.addEventListener('resize', resizeGrid, { passive: true })
  window.addEventListener('resize', handleSearchViewportResize)
  window.visualViewport?.addEventListener('resize', handleSearchViewportResize)
  window.addEventListener('resize', updateGalleryKeyboardViewport, { passive: true })
  window.visualViewport?.addEventListener('resize', updateGalleryKeyboardViewport)
  window.visualViewport?.addEventListener('scroll', updateGalleryKeyboardViewport)
  updateGalleryKeyboardViewport()
  window.addEventListener('scroll', gesture.cancel, true)
  window.addEventListener('scroll', updateGridNavigation, { passive: true })
  window.addEventListener('scroll', maybeLoadMore, { passive: true })
  window.addEventListener('online', retryFailedPage)
  document.addEventListener('visibilitychange', retryFailedPageWhenVisible)
  updateGridNavigation()
  void loadTags()
  if (applyRouteTagFilter()) { void loadPage(); return }
  if (applyUploadedRefresh()) return
  if (applyUploadSettlementRefresh()) return
  const saved = gallerySnapshot(scopeKey(), history.state.galleryReturnKey)
  if (!saved || saved.key !== history.state.galleryReturnKey || saved.position !== history.state.position) { void loadPage(); return }
  restoring = true
  gallerySearch.value = {
    ...createGallerySearchState(gallerySearchKind(saved.searchKind)),
    query: saved.search || '',
    tagIds: [...saved.tags],
    tagMatch: saved.match,
    color: saved.searchColor || '',
    tagSource: saved.tagSource || 'all',
    peopleMode: saved.peopleMode || 'exact',
    peopleMin: saved.peopleMin ?? 1,
    peopleMax: saved.peopleMax ?? 1,
  }
  const { color: _legacyColor, people: _legacyPeople, people_mode: _legacyPeopleMode, people_min: _legacyPeopleMin, people_max: _legacyPeopleMax, ...persistentFilters } = saved.filters
  void _legacyColor; void _legacyPeople; void _legacyPeopleMode; void _legacyPeopleMin; void _legacyPeopleMax
  sort.value = saved.sort === 'color_match' ? 'created_desc' : saved.sort
  // 旧快照可能保存了未来月份或未来日期；恢复时统一收口到北京时间今天，避免刷新后重新露出未来日历。
  const today = galleryChinaDay()
  calendarMonth.value = galleryClampMonth(galleryMonthOf(saved.calendarMonth || today), today)
  const restoredFilters = { ...persistentFilters }
  if ((restoredFilters.date_from && !galleryDayAllowed(restoredFilters.date_from, today))
    || (restoredFilters.date_to && !galleryDayAllowed(restoredFilters.date_to, today))) {
    restoredFilters.date_from = undefined
    restoredFilters.date_to = undefined
  }
  libraryFilters.value = restoredFilters; items.value = saved.items; page.value = saved.page; total.value = saved.total
  appliedRequest = JSON.parse(JSON.stringify(inspirationRequestOptions(gallerySearch.value, sort.value, libraryFilters.value))) as ReturnType<typeof inspirationRequestOptions>
  if (!alive) return
  await nextTick(); restoring = false
  contentZoom.value?.restore(saved.zoom)
  // 隐藏标签页会暂停 requestAnimationFrame；nextTick 后强制布局即可，不等待动画帧。
  void galleryRoot.value?.offsetHeight
  window.scrollTo(0, saved.scroll)
  const card = galleryRoot.value?.querySelector<HTMLElement>(`[data-inspiration-card="${saved.imageID}"]`)
  const item = items.value.find(item => item.business_id === saved.imageID)
  if (item && card) showImageMenu(item, card, saved.x, saved.y, saved.menuScroll)
})
onBeforeUnmount(() => {
  clearListRetry()
  suspendGalleryFocus()
  window.removeEventListener('online', retryFailedPage)
  document.removeEventListener('visibilitychange', retryFailedPageWhenVisible)
  alive = false; clearGalleryDetailSequence(); inspirationDetails.clear(); openVersion += 1; menuVersion += 1; disposeMenu?.(); gesture.cancel(); manageMode.value = false; selectedImageIDs.value = []
  window.removeEventListener('resize', resizeGrid); window.removeEventListener('resize', handleSearchViewportResize); window.visualViewport?.removeEventListener('resize', handleSearchViewportResize)
  window.removeEventListener('resize', updateGalleryKeyboardViewport); window.visualViewport?.removeEventListener('resize', updateGalleryKeyboardViewport); window.visualViewport?.removeEventListener('scroll', updateGalleryKeyboardViewport)
  clearGalleryKeyboard(); document.documentElement.style.removeProperty(GALLERY_KEYBOARD_BOTTOM_VAR)
  window.removeEventListener('scroll', gesture.cancel, true); window.removeEventListener('scroll', updateGridNavigation); window.removeEventListener('scroll', maybeLoadMore); window.clearTimeout(gridNavFrame); tagsVersion += 1; window.clearInterval(processingTimer); if (searchTimer !== undefined) window.clearTimeout(searchTimer); if (searchResultScrollTimer !== undefined) window.clearTimeout(searchResultScrollTimer); if (searchResultScrollFrame !== undefined) cancelAnimationFrame(searchResultScrollFrame); requestVersion += 1
})
</script>

<template>
  <div ref="galleryRoot" class="workspace-page gallery-workspace" :style="{ '--gallery-thumbnail-radius': `${GALLERY_THUMBNAIL_RADIUS}px`, '--gallery-grid-gap': `${GALLERY_GRID_GAP}px`, '--gallery-mobile-grid-gap': `${GALLERY_MOBILE_GRID_GAP}px` }" @touchstart="touchStart" @touchmove="touchMove" @touchend="gesture.cancel(); galleryTouchEnd($event)" @touchcancel="gesture.cancel(); galleryTouchEnd($event)" @click.capture="interceptClick">
    <main id="main-content" class="gallery-main">
      <header class="gallery-page-heading"><h1>{{ t('gallery.title') }}</h1></header>

      <InspirationCalendarSearch v-model:filters="libraryFilters" v-model:month="calendarMonth" :revision="libraryRevision" />

      <GallerySearchPanel v-model="gallerySearch" :tags="tags" :tags-loading="tagsLoading" :show-clear="resetAvailable" toolbar @clear="resetFilters" @search-focus="handleSearchFocus" @search-blur="handleSearchBlur" />

      <div v-if="items.length" class="gallery-meta">
        <div class="gallery-result-summary"><span>{{ filtersActive ? t('gallery.foundCount', { count: total }) : t('gallery.count', { count: total }) }}</span></div>
        <!-- 自绘排序浮层直接锚定在排序按钮下方并覆盖在图片之上，不再经过 ElDropdown/Popper 的缩放过渡与重新定位。 -->
        <div class="gallery-sort" :class="{ 'is-open': sortMenuOpen }" @keydown.esc.stop.prevent="closeSortMenu(true)">
          <div v-if="sortMenuOpen" class="gallery-sort-backdrop" aria-hidden="true" @click="closeSortMenu(true)" @touchmove.prevent @wheel.prevent></div>
          <button
            ref="sortButtonRef"
            type="button"
            class="gallery-sort-button"
            :disabled="colorSearchActive"
            :aria-label="t('gallery.sort')"
            aria-haspopup="menu"
            :aria-expanded="sortMenuOpen"
            aria-controls="gallery-sort-menu"
            @click="toggleSortMenu"
            @keydown.down.prevent="openSortMenu"
            @keydown.up.prevent="openSortMenu"
          >
            <el-icon aria-hidden="true"><Sort /></el-icon>
            <span>{{ sortLabel }}</span>
            <el-icon class="sort-chevron" aria-hidden="true"><ArrowDown /></el-icon>
          </button>
          <div
            v-if="sortMenuOpen"
            id="gallery-sort-menu"
            ref="sortMenuRef"
            class="gallery-sort-menu"
            role="menu"
            :aria-label="t('gallery.sort')"
            @keydown.down.prevent="focusSortOption(1)"
            @keydown.up.prevent="focusSortOption(-1)"
            @keydown.home.prevent="focusSortOption(0, 'first')"
            @keydown.end.prevent="focusSortOption(0, 'last')"
          >
            <button
              v-for="option in sortOptions"
              :key="option.value"
              type="button"
              class="gallery-sort-option"
              :class="{ active: sort === option.value }"
              role="menuitemradio"
              :aria-checked="sort === option.value"
              :disabled="colorSearchActive"
              @click="chooseSort(option.value)"
            >
              <span>{{ t(option.label) }}</span>
              <el-icon v-if="sort === option.value" aria-hidden="true"><Check /></el-icon>
            </button>
          </div>
        </div>
      </div>

      <div v-if="error" class="inline-error" role="alert"><span>{{ error }}</span><el-button text :disabled="loading" @click="loadPage(errorPage)">{{ t('gallery.retry') }}</el-button></div>

      <ContentZoom v-if="items.length" ref="contentZoom" enabled class="gallery-grid-zoom"><TransitionGroup tag="section" name="gallery-grid" move-class="gallery-grid-move" class="inspiration-grid" :class="{ 'is-dense': gridColumns > 5, 'is-focus-jump': focusedImageID !== '', 'is-pinching': gridPinching }" data-content-zoom-ignore :style="{ '--grid-columns': gridColumns, paddingTop: `${focusSpacerTop}px`, paddingBottom: `${focusSpacerBottom}px` }" :aria-label="t('gallery.title')">
        <article v-for="(item, index) in displayedItems" :key="item.business_id" class="inspiration-card" :class="{ 'is-manage-selected': manageMode && selectedImageIDs.includes(item.business_id), 'is-manage-mode': manageMode, 'is-focus-reveal': focusedImageID === item.business_id, 'is-focus-ghost-source': focusGhostID === item.business_id }" tabindex="0" :aria-selected="manageMode ? selectedImageIDs.includes(item.business_id) : undefined" :data-inspiration-card="item.business_id" :style="{ '--card-index': index % 8 }">
          <span v-if="manageMode" class="manage-selection-indicator" :class="{ selected: selectedImageIDs.includes(item.business_id) }" aria-hidden="true">
            <el-icon v-if="selectedImageIDs.includes(item.business_id)"><Check /></el-icon>
          </span>
          <RouterLink class="inspiration-link" @click.capture="handleGalleryImageClick($event, item)" :data-shared-transition="item.business_id" :to="`/inspirations/${item.business_id}`" :aria-label="manageMode ? t('gallery.management.selectImage', { name: item.file_name || t('gallery.untitled') }) : t('gallery.openImage', { name: item.file_name || t('gallery.untitled') })">
            <div class="gallery-image-frame"><InspirationThumbnail :record="item" detail-transition /></div>
          </RouterLink>
        </article>
      </TransitionGroup></ContentZoom>

      <section v-else-if="!loading && !error && filtersActive" class="gallery-empty gallery-filter-empty">
        <div class="empty-art" aria-hidden="true"><el-icon><Search /></el-icon></div>
        <p class="eyebrow">{{ t('gallery.noMatchesEyebrow') }}</p><h2>{{ galleryFilteredEmptyTitle }}</h2>
        <el-button @click="resetFilters">{{ t('gallery.clearFilters') }}</el-button>
      </section>

      <section v-else-if="!loading && !error" class="gallery-empty">
        <div class="empty-art" aria-hidden="true"><el-icon><PictureFilled /></el-icon></div>
        <p class="eyebrow">{{ t('gallery.emptyTitle') }}</p><h2>{{ t('gallery.emptyText') }}</h2>
      </section>

      <!-- 自动翻页哨兵位于真实网格之后、骨架之前，滚动接近时自动加载下一页。 -->
      <div ref="loadMoreSentinel" class="gallery-load-sentinel" aria-hidden="true" />
      <section v-if="skeletonCount" class="inspiration-grid gallery-skeleton-grid" :style="{ '--grid-columns': gridColumns }" aria-hidden="true">
        <span v-for="n in skeletonCount" :key="`gallery-skeleton-${n}`" class="gallery-skeleton-card" />
      </section>
      <span v-if="loading" class="sr-only" role="status">{{ t('common.loading') }}</span>

    </main>
    <Transition name="gallery-manage-bar">
      <section v-if="manageMode" class="gallery-manage-bar" role="toolbar" :aria-label="t('contextMenu.batchImage')">
        <div class="gallery-manage-summary">
          <button type="button" :disabled="managementBusy" :aria-label="t('gallery.management.exit')" :title="t('gallery.management.exit')" @click="exitManagement"><el-icon aria-hidden="true"><Close /></el-icon></button>
          <strong>{{ t('gallery.management.selected', { count: selectedImageCount }) }}</strong>
        </div>
        <div class="gallery-manage-actions">
          <button type="button" :disabled="managementBusy || !selectedImageCount" :aria-label="t('gallery.management.download')" :title="t('gallery.management.download')" @click="downloadManagedImages"><el-icon aria-hidden="true"><Download /></el-icon></button>
          <button type="button" :disabled="managementBusy || !selectedImageCount" :aria-label="t('gallery.management.add')" :title="t('gallery.management.add')" @click="openManagementProjectPicker"><el-icon aria-hidden="true"><Plus /></el-icon></button>
          <button type="button" class="is-danger" :disabled="managementBusy || !selectedImageCount" :aria-label="t('gallery.management.delete')" :title="t('gallery.management.delete')" @click="deleteManagedImages"><el-icon aria-hidden="true"><Delete /></el-icon></button>
        </div>
      </section>
    </Transition>
    <el-dialog v-model="batchProjectPickerOpen" :title="t('gallery.management.projectPickerTitle')" width="min(460px, calc(100vw - 24px))" append-to-body>
      <div v-if="batchProjectsLoading" class="gallery-project-picker-state" role="status"><span class="loading-dot"></span>{{ t('common.loading') }}</div>
      <div v-else-if="batchProjects.length" class="gallery-project-picker-list">
        <button v-for="project in batchProjects" :key="project.business_id" type="button" :disabled="managementBusy" @click="addManagedImagesToProject(project)">
          <span>{{ project.title || t('projects.editorTitlePlaceholder') }}</span>
          <el-icon aria-hidden="true"><Plus /></el-icon>
        </button>
      </div>
      <div v-else class="gallery-project-picker-state">{{ t('gallery.management.projectPickerEmpty') }}</div>
    </el-dialog>
    <!-- 加号提升到 body 顶层并始终渲染，避免路由过渡/局部层叠上下文造成时隐时现，批量模式也保持可见。 -->
    <Teleport to="body">
      <CreateFab class="gallery-create-fab" :class="{ 'is-batch': manageMode }" :label="t('gallery.newImage')" @select="openUploadPicker" />
    </Teleport>
    <input ref="uploadInput" class="gallery-upload-input" type="file" accept="image/*,.heic,.heif" multiple tabindex="-1" aria-hidden="true" @change="onUploadInput" />
    <div v-if="items.length > 5" ref="gridNavTrack" class="gallery-side-nav" :class="{ visible: gridNavVisible, dragging: gridNavDragging }" role="slider" tabindex="0" :aria-label="t('gallery.listPosition')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(gridNavTop * 100)" @pointerdown="startGridNavigation" @pointermove="moveGridNavigation" @pointerup="endGridNavigation" @pointercancel="endGridNavigation" @lostpointercapture="endGridNavigation" @keydown.home.prevent="seekGalleryEdge(0)" @keydown.end.prevent="seekGalleryEdge(1)">
      <span ref="gridNavThumb" class="gallery-side-nav-thumb" :style="{ top: `${gridNavThumbTop}px` }" />
    </div>
    <footer class="workspace-footer"><span>{{ t('common.brand') }}</span><span>{{ t('common.footer') }}</span></footer>
  </div>
</template>
<style scoped>
/* 手机优先露出搜索与图片；桌面按可用区域增加列数，卡片本身不增加外框。 */
.gallery-page-heading { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.gallery-main { padding-top: 14px; }
.gallery-workspace { --gallery-grid-zoom: 1; }
.gallery-upload-input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; clip-path: inset(50%); }
.gallery-grid-zoom { display: block; }
.gallery-load-sentinel { width: 100%; height: 1px; }
.gallery-skeleton-grid { margin: 6px 0 0; pointer-events: none; }
.gallery-skeleton-card { position: relative; display: block; aspect-ratio: 2 / 3; overflow: hidden; border-radius: var(--gallery-thumbnail-radius, 12px); background: var(--surface-muted); }
.gallery-skeleton-card::after { position: absolute; inset: 0; background: linear-gradient(100deg, transparent 20%, color-mix(in srgb, var(--ink) 10%, transparent) 45%, transparent 70%); content: ''; transform: translateX(-100%); animation: gallery-skeleton-shimmer 1.4s ease-in-out infinite; }
@keyframes gallery-skeleton-shimmer { to { transform: translateX(100%); } }
.gallery-workspace > .workspace-footer { padding-top: 10px; padding-bottom: 12px; }
.gallery-create-fab :deep(.create-fab) { bottom: calc(86px + env(safe-area-inset-bottom)); }
.gallery-meta { justify-content: space-between; margin: 6px 0 6px; }
.gallery-result-summary { display: flex; align-items: center; gap: 10px; }
.gallery-sort { position: relative; display: flex; align-items: center; }
.gallery-sort-backdrop { position: fixed; z-index: 55; inset: 0; background: transparent; }
/* 自绘排序浮层：锚定在排序按钮正下方并直接盖在图片网格之上，不参与文档流，也不从页面底部过渡。 */
.gallery-sort-menu { position: absolute; z-index: 60; top: calc(100% + 2px); right: 0; display: grid; min-width: 148px; gap: 2px; padding: 6px; border: 1px solid var(--line); border-radius: 14px; background: color-mix(in srgb, var(--surface-overlay) 96%, transparent); box-shadow: var(--shadow); }
.gallery-sort-option { display: flex; min-height: 40px; align-items: center; justify-content: space-between; gap: 10px; padding: 0 10px; border: 0; border-radius: 10px; background: transparent; color: var(--ink-soft); font: inherit; font-size: 13px; text-align: left; white-space: nowrap; cursor: pointer; }
.gallery-sort-option:hover, .gallery-sort-option:focus-visible { background: var(--surface-soft); color: var(--ink); outline: none; }
.gallery-sort-option.active { color: var(--accent); font-weight: 600; }
.gallery-sort-option:disabled { cursor: default; opacity: .5; }
.gallery-sort-option .el-icon { flex: 0 0 auto; font-size: 14px; }
.gallery-sort-button { display: inline-flex; min-height: 38px; align-items: center; gap: 6px; padding: 0 8px; border: 0; border-radius: 999px; background: transparent; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.gallery-sort-button:hover:not(:disabled), .gallery-sort-button:focus-visible { background: var(--surface-soft); color: var(--ink); outline: none; }
.gallery-sort-button:disabled { cursor: default; opacity: .72; }
.sort-chevron { font-size: 11px; }
/*
 * 批量操作栏采用 iPhone 系统底部工具栏的材质和比例：
 * 单一胶囊容器、背景毛玻璃、系统蓝/系统红图标、圆形按压反馈；
 * 不再为每个图标套独立描边方块。颜色只作用于本工具栏，不改变全站色盘。
 */
.gallery-manage-bar {
  --manage-bar-bg: rgb(255 255 255 / 78%); --manage-bar-bg-solid: #fff;
  --manage-bar-label: #1c1c1e; --manage-bar-secondary: #8e8e93;
  --manage-bar-blue: #4f5ff2; --manage-bar-red: #ff5b6e;
  --manage-bar-hover: rgb(118 118 128 / 12%); --manage-bar-press: rgb(118 118 128 / 18%);
  --manage-bar-separator: rgb(60 60 67 / 14%); --manage-bar-border: rgb(0 0 0 / 6%);
  --manage-bar-edge: rgb(255 255 255 / 68%);
  --manage-bar-shadow: 0 12px 34px rgb(0 0 0 / 18%), 0 2px 7px rgb(0 0 0 / 7%);
  position: fixed; z-index: 55; bottom: calc(86px + env(safe-area-inset-bottom)); left: calc(50% + 113px);
  display: flex; width: min(520px, calc(100vw - 300px)); height: 62px; align-items: center; justify-content: space-between; gap: 10px;
  margin: 0; padding: 8px; border: 1px solid var(--manage-bar-border); border-radius: 31px; background: var(--manage-bar-bg);
  box-shadow: inset 0 1px 0 var(--manage-bar-edge), var(--manage-bar-shadow); transform: translateX(-50%);
  -webkit-backdrop-filter: blur(28px) saturate(180%) !important; backdrop-filter: blur(28px) saturate(180%) !important;
}
:root[data-theme='dark'] .gallery-manage-bar {
  --manage-bar-bg: rgb(28 28 30 / 78%); --manage-bar-bg-solid: #1c1c1e;
  --manage-bar-label: rgb(255 255 255 / 92%); --manage-bar-secondary: #98989d;
  --manage-bar-blue: #8a94ff; --manage-bar-red: #ff8a96;
  --manage-bar-hover: rgb(255 255 255 / 10%); --manage-bar-press: rgb(255 255 255 / 16%);
  --manage-bar-separator: rgb(255 255 255 / 12%); --manage-bar-border: rgb(255 255 255 / 12%);
  --manage-bar-edge: rgb(255 255 255 / 14%);
  --manage-bar-shadow: 0 14px 38px rgb(0 0 0 / 48%), 0 2px 7px rgb(0 0 0 / 28%);
}
.gallery-manage-summary { display: flex; min-width: 0; align-items: center; gap: 2px; padding-right: 8px; border-right: 1px solid var(--manage-bar-separator); }
.gallery-manage-summary strong { min-width: 0; overflow: hidden; color: var(--manage-bar-label); font-size: 15px; font-weight: 600; letter-spacing: -.01em; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.gallery-manage-summary button, .gallery-manage-actions button { display: inline-flex; flex: 0 0 auto; width: 44px; height: 44px; min-width: 44px; min-height: 44px; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--manage-bar-blue); font: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; transition: background-color .16s ease, opacity .16s ease, transform .12s ease; }
.gallery-manage-summary button { color: var(--manage-bar-secondary); }
.gallery-manage-summary button .el-icon { font-size: 18px; }
.gallery-manage-actions { display: flex; flex: 1 1 auto; min-width: 0; align-items: center; justify-content: space-evenly; gap: 2px; }
.gallery-manage-actions button .el-icon { font-size: 21px; }
.gallery-manage-summary button:hover:not(:disabled), .gallery-manage-actions button:hover:not(:disabled), .gallery-manage-summary button:focus-visible, .gallery-manage-actions button:focus-visible { background: var(--manage-bar-hover); }
.gallery-manage-summary button:hover:not(:disabled), .gallery-manage-summary button:focus-visible { color: var(--manage-bar-label); }
.gallery-manage-summary button:focus-visible, .gallery-manage-actions button:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
.gallery-manage-summary button:active:not(:disabled), .gallery-manage-actions button:active:not(:disabled) { background: var(--manage-bar-press); transform: scale(.94); }
.gallery-manage-summary button:disabled, .gallery-manage-actions button:disabled { opacity: .32; cursor: default; }
.gallery-manage-actions button.is-danger { color: var(--manage-bar-red); }
/* 管理圆圈随卡片宽度整体缩放：五列保持最大尺寸，十列及更密集时圆、边框、勾选图标和偏移同步缩小。 */
.inspiration-card.is-manage-mode { container-type: inline-size; }
.manage-selection-indicator { position: absolute; z-index: 5; top: clamp(1px, 9cqw, 7px); right: clamp(1px, 9cqw, 7px); display: grid; width: clamp(3px, 28cqw, 23px); height: clamp(3px, 28cqw, 23px); place-items: center; border: clamp(.5px, 2.6cqw, 2px) solid rgb(255 255 255 / 92%); border-radius: 50%; background: rgb(18 22 20 / 38%); color: #fff; box-shadow: 0 clamp(.5px, 1cqw, 1px) clamp(2px, 7cqw, 6px) rgb(0 0 0 / 28%); pointer-events: none; }
.manage-selection-indicator.selected { background: var(--accent); }
.manage-selection-indicator .el-icon { font-size: clamp(2px, 15cqw, 14px); }
.inspiration-card.is-manage-selected :deep(.thumbnail-frame), .inspiration-card.is-manage-selected .gallery-image-frame { outline: clamp(.5px, 2.6cqw, 2px) solid var(--accent); outline-offset: clamp(.5px, 1cqw, 1px); }
.gallery-project-picker-list { display: grid; max-height: min(56dvh, 430px); gap: 6px; overflow-y: auto; }
.gallery-project-picker-list button { display: flex; min-height: 48px; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--ink); cursor: pointer; font: inherit; font-size: 13px; text-align: left; }
.gallery-project-picker-list button:hover { border-color: var(--accent); }
.gallery-project-picker-state { display: flex; min-height: 90px; align-items: center; justify-content: center; gap: 8px; color: var(--muted); font-size: 13px; }
.gallery-manage-bar-enter-active, .gallery-manage-bar-leave-active { transition: opacity 160ms ease, transform 200ms cubic-bezier(.22, 1, .36, 1); }
.gallery-manage-bar-enter-from, .gallery-manage-bar-leave-to { opacity: 0; transform: translate(-50%, 12px); }
.inspiration-grid { grid-template-columns: repeat(var(--grid-columns, 4), minmax(0, 1fr)); gap: var(--gallery-grid-gap, 6px); touch-action: pan-y; }
.inspiration-grid.is-dense { gap: 0; }
.inspiration-grid.is-dense .gallery-image-note, .inspiration-grid.is-dense .inspiration-card :deep(.thumbnail-anchor-title) { display: none !important; }
.gallery-grid-move { transition: transform .24s cubic-bezier(.2,.75,.25,1); }
/* 密集档跳转期间禁用全网格 FLIP，避免为上百张图片逐一测量几何；目标图片用单独的轻量入场动画。 */
.inspiration-grid.is-focus-jump .gallery-grid-move { transition: none !important; }
/* 两指缩放本就会逐帧重排；不叠加全网格 FLIP，保证跟手不卡顿。 */
.inspiration-grid.is-pinching .gallery-grid-move { transition: none !important; }
.inspiration-card.is-focus-reveal { animation: gallery-focus-reveal .26s cubic-bezier(.2,.75,.25,1) backwards; }
.inspiration-card.is-focus-ghost-source { visibility: hidden !important; }
@keyframes gallery-focus-reveal { from { opacity: .35; transform: scale(.72); } to { opacity: 1; transform: scale(1); } }
/* 右侧快速定位：透明命中区保持触控手感，视觉只保留 3px 细轨道和 7×18px 滑块，拖动时不再膨胀成粗柱。 */
.gallery-side-nav { position: fixed; z-index: 35; top: 42%; right: 0; width: 32px; height: 120px; border-radius: 999px; background: transparent; opacity: .5; touch-action: none; transition: opacity .18s; cursor: grab; }
.gallery-side-nav::before { position: absolute; top: 0; right: 6px; bottom: 0; width: 3px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 18%, transparent); content: ''; }
.gallery-side-nav:hover, .gallery-side-nav:focus-visible, .gallery-side-nav.visible { opacity: .95; outline: none; }
.gallery-side-nav:focus-visible::before { background: var(--accent); }
.gallery-side-nav.dragging { opacity: 1; cursor: grabbing; }
.gallery-side-nav-thumb { position: absolute; top: 0; right: 4px; width: 7px; height: 18px; border-radius: 999px; background: var(--surface-overlay); box-shadow: 0 1px 3px rgb(0 0 0 / 22%), 0 0 0 1px color-mix(in srgb, var(--ink) 8%, transparent); transition: width .16s ease, right .16s ease, box-shadow .16s ease; pointer-events: none; }
.gallery-side-nav.dragging .gallery-side-nav-thumb { right: 3px; width: 9px; box-shadow: 0 2px 7px rgb(0 0 0 / 28%), 0 0 0 1px color-mix(in srgb, var(--ink) 10%, transparent); }
.inspiration-card { position: relative; border-radius: var(--gallery-thumbnail-radius, 12px); scroll-margin-top: 78px; -webkit-touch-callout: none; }
@media (prefers-reduced-motion: reduce) { .gallery-grid-move, .gallery-manage-bar-enter-active, .gallery-manage-bar-leave-active { transition: none; } .inspiration-card.is-focus-reveal { animation: none; } .gallery-skeleton-card::after { animation: none; } }
@media (prefers-reduced-transparency: reduce) {
  .gallery-manage-bar { background: var(--manage-bar-bg-solid); -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
}
.inspiration-card img { -webkit-user-drag: none; }
.inspiration-card:focus-visible { outline: none; }
.inspiration-card :deep(.thumbnail-frame) { aspect-ratio: 2 / 3; border: 0 !important; border-radius: var(--gallery-thumbnail-radius, 12px) !important; background: transparent !important; box-shadow: none !important; }
.inspiration-grid.is-dense .inspiration-card :deep(.thumbnail-frame), .inspiration-grid.is-dense .inspiration-card :deep(.thumbnail-image), .inspiration-grid.is-dense .gallery-image-frame { border-radius: 0 !important; }
.inspiration-card:hover :deep(.thumbnail-frame), .inspiration-card:focus-within :deep(.thumbnail-frame) { border: 0 !important; box-shadow: none !important; }
.inspiration-card:focus-visible :deep(.thumbnail-frame) { outline: 3px solid var(--focus); outline-offset: 3px; }
.gallery-image-frame { position: relative; border: 0 !important; border-radius: var(--gallery-thumbnail-radius, 12px); background: transparent !important; box-shadow: none !important; }
.inspiration-card:hover .gallery-image-frame, .inspiration-card:focus-within .gallery-image-frame { box-shadow: none !important; }
.gallery-image-note { overflow: hidden; margin: 0; padding: 7px 2px 2px; color: var(--ink); font-size: 13px; line-height: 1.5; white-space: nowrap; text-overflow: ellipsis; }
@media (max-width: 768px) {
  .gallery-page-heading { position: static; width: auto; height: 44px; margin: 0; padding: 0; overflow: visible; clip: auto; white-space: normal; }
  .gallery-main { width: calc(100% - 12px); padding: 4px 0 calc(112px + env(safe-area-inset-bottom)) !important; }
  .gallery-main { padding-bottom: calc(96px + env(safe-area-inset-bottom)) !important; }
  .gallery-create-fab :deep(.create-fab) { bottom: calc(78px + env(safe-area-inset-bottom)); }
  /* 结果统计与排序行收紧为 32px 可视高度，减少搜索框与图片网格之间的空白。 */
  .gallery-meta { margin: 2px 0 3px; min-height: 28px; }
  .gallery-workspace > .workspace-footer { padding-top: 8px; padding-bottom: 8px; }
  .gallery-sort-button { min-height: 28px; padding-inline: 4px; }
  .gallery-manage-bar { right: 12px; bottom: calc(82px + env(safe-area-inset-bottom)); left: 12px; width: auto; height: 60px; transform: none; padding: 7px 8px; }
  .gallery-manage-summary { width: auto; flex: 0 0 auto; justify-content: flex-start; padding-right: 6px; }
  .gallery-manage-actions { display: flex; width: auto; flex: 1 1 auto; justify-content: space-evenly; gap: 2px; }
  .gallery-manage-actions button { min-height: 44px; justify-content: center; padding: 0; }
  .gallery-manage-actions button .el-icon { font-size: 21px; }
  .gallery-manage-bar-enter-from, .gallery-manage-bar-leave-to { transform: translateY(12px); }
  .inspiration-grid { gap: var(--gallery-mobile-grid-gap, 6px); }
  .inspiration-grid.is-dense { gap: 0; }
  /* 结果行上移后，滚动滑块固定在 42% 处会压住排序箭头；移动端下移到图片区域（至少从网格顶部开始）。 */
  .gallery-side-nav { top: max(52%, 424px); right: 0; }
  .inspiration-card :deep(.thumbnail-frame) { border-radius: var(--gallery-thumbnail-radius, 12px) !important; }
}
/* 高度不足时没有足够空间把滑块放在图片区域，隐藏自定义滑块，保留系统滚动，避免遮挡控件。 */
@media (max-width: 768px) and (max-height: 639px) {
  .gallery-side-nav { display: none; }
}
@media (min-width: 769px) {
  .inspiration-grid { grid-template-columns: repeat(var(--grid-columns, 4), minmax(0, 1fr)); gap: var(--gallery-grid-gap, 6px); }
}
@media (min-width: 1600px) { .gallery-main { max-width: none; } }
</style>
