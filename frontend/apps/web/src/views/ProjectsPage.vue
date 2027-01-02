<script setup lang="ts">
import ContentZoom from '../components/ContentZoom.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, ArrowRight, Calendar, Camera, Check, Close, Delete, Files, Location, More, Search, UploadFilled, User, VideoCamera } from '@element-plus/icons-vue'
import ProjectCalendarSearch from '../components/ProjectCalendarSearch.vue'
import ProjectCoverImage from '../components/ProjectCoverImage.vue'
import ProjectShootingFields from '../projects/views/ProjectShootingFields.vue'
import { api } from '../api/client'
import { ApiError, type PageResult, type ProjectSaveInput, type ProjectShooting, type ProjectShotStatus, type ProjectSummary } from '../api/types'
import { backendHealthState } from '../backendHealth'
import { createLongPress } from '../context-menu/longPress'
import { galleryChinaDay, galleryMonthOf } from '../galleryCalendar'
import { filterProjects, formatProjectDay, PROJECT_LOAD_MAX_PAGES, PROJECT_LOAD_PAGE_SIZE, projectCalendarCounts, projectShotStatusCounts } from '../projects/projectCalendar'
import { backendSupportsProjectCardDetails, projectShootingSavePayload } from '../projects/projectBackendCompatibility'
import { defaultProjectTitle } from '../projects/projectDefaults'
import { shootingNavigationUrl, shootingTimeRangeLabel } from '../projects/shootingPresentation'
import { projectUploadLimit } from '../projects/projectUploadLimit'
import { scheduleTitlePreview } from '../projects/workflowPresentation'

const { t, locale } = useI18n({ useScope: 'global' })
const router = useRouter()
const route = useRoute()
const allProjects = ref<ProjectSummary[]>([])
const query = ref('')
const activeShotStatus = ref<ProjectShotStatus | ''>('')
const shotStatuses: ProjectShotStatus[] = ['unfinished', 'in_progress', 'completed']
/** 日历默认展示北京时间当前月份；切月只改这里，不重新拉取数据。 */
const calendarMonth = ref(galleryMonthOf(galleryChinaDay()))
/** 当前按拍摄日筛选的日期（YYYY-MM-DD），空字符串表示未按日期筛选。 */
const selectedDate = ref('')
/** 全量拉取达到页数上限、仍有未加载数据时置为 true，用于提示用户用搜索缩小范围。 */
const truncated = ref(false)
const completionBusyID = ref('')
const page = ref(1)
const pageSize = 20
const loading = ref(true)
const failed = ref(false)
const dialogOpen = ref(false)
const saving = ref(false)
const title = ref('')
const shooting = ref<ProjectShooting>({ start_at: null, end_at: null, location: '', person: '', kind: '', content: '', location_lat: null, location_lng: null })
const shootingError = ref('')
const coverEmoji = ref('')
const coverKey = ref('')
const coverFileName = ref('')
const coverPreview = ref('')
const coverLoading = ref(false)
const maxUploadBytes = ref(50 * 1024 * 1024)
const deletingID = ref('')
/** 同一时间只允许一个删除确认框，避免长按与菜单重复触发多个确认。 */
const deletePromptOpen = ref(false)
onBeforeRouteLeave(to => to.path !== '/spaces' || (!dialogOpen.value && !saving.value && !coverLoading.value && !deletingID.value))
const fileInput = ref<HTMLInputElement | null>(null)
const emojiPool = ['✨', '🌿', '🪴', '🌈', '🌙', '🧩', '🪄', '🪷', '🧸', '🌻', '🪐', '📚', '🎨', '🎧', '🧵', '☕']
let searchTimer: number | undefined
let loadGeneration = 0
let pressedRecord: ProjectSummary | null = null
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const allStatusCount = computed(() => allProjects.value.length)
/** 状态筛选按钮的读屏计数来自全部已加载策划，不随状态筛选与日期筛选变化。 */
const shotStatusCounts = computed(() => projectShotStatusCounts(allProjects.value))
/** 日历每日数量只受搜索词影响（数据按 query 拉取），不受当前状态筛选与日期筛选影响。 */
const calendarCounts = computed(() => projectCalendarCounts(allProjects.value))
/** 可见列表 = 已加载策划按拍摄状态与拍摄日（AND）本地筛选；无日期筛选时保留无拍摄日的策划。 */
const filteredProjects = computed(() => filterProjects(allProjects.value, { status: activeShotStatus.value, day: selectedDate.value }))
const projectFiltersActive = computed(() => Boolean(query.value.trim() || activeShotStatus.value || selectedDate.value))
/** 空态文案必须区分“完全没有策划”“日期无策划”和“日期内不符合其他条件”，不能把所有空列表都称作无策划。 */
const projectFilteredEmptyTitle = computed(() => {
  if (!projectFiltersActive.value) return t('projects.emptyTitle')
  const hasQuery = Boolean(query.value.trim())
  const hasStatus = Boolean(activeShotStatus.value)
  if (selectedDate.value) return t(hasQuery || hasStatus ? 'projects.dateFilteredEmpty' : 'projects.dateEmpty')
  if (hasQuery && hasStatus) return t('projects.filteredEmpty')
  if (hasQuery) return t('projects.searchEmpty')
  if (hasStatus) return t('projects.statusEmpty')
  return t('projects.filteredEmpty')
})
/** 分页总数与页数均由本地筛选结果计算，不再使用服务端 total。 */
const total = computed(() => filteredProjects.value.length)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
/** 当前页码夹在有效范围内，删除或状态切换导致列表收缩时不会停留在空页。 */
const currentPage = computed(() => Math.min(page.value, pageCount.value))
const records = computed(() => filteredProjects.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize))
const selectedDateLabel = computed(() => selectedDate.value ? formatProjectDay(selectedDate.value, locale.value) : '')
const truncatedNotice = computed(() => t('projects.calendar.truncated', { max: number(PROJECT_LOAD_MAX_PAGES * PROJECT_LOAD_PAGE_SIZE) }))
const schedulePreview = computed(() => scheduleTitlePreview(
  shooting.value,
  locale.value,
  shooting.value.kind ? t(`projects.shooting.${shooting.value.kind}`) : '',
))
/** 旧后端不支持新增字段时隐藏新控件并剥离未知载荷；升级后端后自动恢复完整能力。 */
const supportsProjectCardDetails = computed(() => backendSupportsProjectCardDetails(backendHealthState.version))

const emptyDocument = { type: 'doc', content: [{ type: 'paragraph' }] }

/** 每次新建自动从精选 emoji 中选一项，用户上传封面后才清空该字段。 */
function openCreate() {
  title.value = defaultProjectTitle(locale.value)
  shooting.value = { start_at: null, end_at: null, location: '', person: '', kind: '', content: '', location_lat: null, location_lng: null }
  shootingError.value = ''
  coverEmoji.value = emojiPool[Math.floor(Math.random() * emojiPool.length)]
  coverKey.value = ''
  coverFileName.value = ''
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
  coverPreview.value = ''
  dialogOpen.value = true
}

/** 以服务端压缩接口上传可选封面，页面仅保留 storekey 和短期预览 URL。 */
async function selectCover(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if ((event.target as HTMLInputElement).value) (event.target as HTMLInputElement).value = ''
  if (!file) return
  if (file.size > maxUploadBytes.value) { ElMessage.error(t('projects.fileTooLarge')); return }
  coverLoading.value = true
  try {
    const result = await api.uploadProjectCover(file)
    if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
    coverPreview.value = URL.createObjectURL(file)
    coverKey.value = result.storekey
    coverFileName.value = result.file_name
    coverEmoji.value = ''
  } catch { ElMessage.error(t('projects.saveError')) }
  finally { coverLoading.value = false }
}

function removeCover() {
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
  coverPreview.value = ''
  coverKey.value = ''
  coverFileName.value = ''
  coverEmoji.value = emojiPool[Math.floor(Math.random() * emojiPool.length)]
}

/** 新建操作先保存一个版本化空文档，再进入自动保存编辑器。 */
async function createProject() {
  if (!title.value.trim() || saving.value) return
  saving.value = true
  try {
    const supportsCardDetails = supportsProjectCardDetails.value
    const input: ProjectSaveInput = {
      title: title.value.trim(), cover_emoji: coverEmoji.value, cover_image_key: coverKey.value,
      cover_file_name: coverFileName.value, shooting: projectShootingSavePayload(shooting.value, supportsCardDetails),
      ...(supportsCardDetails ? { shooting_schema_version: 2 } : {}),
      document_schema_version: 1, document: emptyDocument, revision: 1,
    }
    const project = await api.createProject(input)
    dialogOpen.value = false
    await router.push(`/projects/${project.business_id}/edit`)
  } catch (error) {
    shootingError.value = error instanceof ApiError && String(error.details?.field ?? '').startsWith('shooting') ? t('projects.shooting.invalid') : ''
    ElMessage.error(shootingError.value || t('projects.saveError'))
  }
  finally { saving.value = false }
}

/**
 * 按当前搜索词全量加载策划（不含 status），再交给本地计算完成状态计数、日历计数、日期/状态筛选与分页。
 * 取舍：/projects 不支持按拍摄日过滤，单页上限 100；为了让日历跨月计数、点击任意日期都能立即筛选，
 * 这里最多翻 PROJECT_LOAD_MAX_PAGES 页（20 页 = 2000 条），达到上限后保留已加载数据并提示用搜索缩小范围。
 * 任一分页响应不合法或请求失败都清空数据并进入可重试错误态；代次校验防止迟到的旧搜索覆盖新结果。
 * 兼容旧版 Go 导出的首字母大写字段 Items/Total。
 */
async function loadProjects() {
  const generation = ++loadGeneration
  // 手动重载（删除、完成勾选、重试）已按当前搜索词拉取，取消尚未触发的搜索防抖，避免重复请求。
  if (searchTimer) { window.clearTimeout(searchTimer); searchTimer = undefined }
  loading.value = true
  failed.value = false
  truncated.value = false
  try {
    const collected: ProjectSummary[] = []
    let expectedTotal = 0
    for (let pageNumber = 1; pageNumber <= PROJECT_LOAD_MAX_PAGES; pageNumber += 1) {
      const result = await api.projects(pageNumber, PROJECT_LOAD_PAGE_SIZE, query.value, '', '') as PageResult<ProjectSummary> & { Items?: ProjectSummary[]; Total?: number }
      if (generation !== loadGeneration) return
      const items = Array.isArray(result?.items) ? result.items : result?.Items
      const resultTotal = typeof result?.total === 'number' ? result.total : result?.Total
      if (!Array.isArray(items) || typeof resultTotal !== 'number' || !Number.isFinite(resultTotal)) throw new Error('invalid_projects_response')
      expectedTotal = resultTotal
      collected.push(...items)
      // 空页、不足一页或已取完 total 即停止，避免服务端 total 异常时继续无意义翻页。
      if (items.length < PROJECT_LOAD_PAGE_SIZE || collected.length >= resultTotal) break
    }
    if (generation !== loadGeneration) return
    allProjects.value = collected
    truncated.value = collected.length < expectedTotal
  } catch {
    if (generation === loadGeneration) { allProjects.value = []; truncated.value = false; failed.value = true }
  }
  finally { if (generation === loadGeneration) loading.value = false }
}

/** 列表条件变化后回到第 1 页；分页已改为本地切片，不再触发接口请求。 */
function resetPage() {
  if (page.value !== 1) page.value = 1
}

/** 本地分页跳转：目标页码限制在 1 到总页数之间。 */
function goToPage(target: number) {
  page.value = Math.min(Math.max(1, target), pageCount.value)
}

/**
 * 仅切换日历展示月份，不重新请求数据；若已选日期不在新月份则清除日期筛选并回到第 1 页，
 * 避免旧日期条件把新月份的日历和列表筛空。
 */
function changeCalendarMonth(month: string) {
  if (!month || month === calendarMonth.value) return
  calendarMonth.value = month
  if (selectedDate.value && selectedDate.value.slice(0, 7) !== month) {
    selectedDate.value = ''
    resetPage()
  }
}

/** 点击日历日期写入或取消日期筛选（组件在重复点击已选日时回传空字符串），并回到第 1 页。 */
function changeSelectedDate(day: string) {
  selectedDate.value = day
  resetPage()
}

/** 清除已选拍摄日期，列表恢复显示全部拍摄日；页码回到第 1 页。 */
function clearSelectedDate() {
  if (!selectedDate.value) return
  selectedDate.value = ''
  resetPage()
}

/** 清除搜索、状态与日期条件；搜索词变化有 250ms 防抖，下一帧立即重载并取消待执行计时器，避免闪现旧的“还没有拍摄策划”。 */
function clearProjectFilters() {
  const hadQuery = Boolean(query.value.trim())
  query.value = ''
  activeShotStatus.value = ''
  selectedDate.value = ''
  resetPage()
  if (hadQuery) void nextTick(() => loadProjects())
}

/** 卡片右上角菜单只保留删除；拍摄模式入口固定显示在卡片右下角。 */
function handleProjectCommand(command: string | number | object, item: ProjectSummary) {
  const action = String(command)
  if (action === 'delete') void removeProject(item)
}

/** 长按整张卡片（标题链接除外）达到 500ms 后进入删除确认；菜单和状态按钮不触发。 */
const cardLongPress = createLongPress(() => {
  const item = pressedRecord
  pressedRecord = null
  if (item) void removeProject(item)
})
function cardPressStart(event: PointerEvent, record: ProjectSummary) {
  if ((event.pointerType === 'mouse' && event.button !== 0) || deletingID.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('button, a:not(.project-card-link)')) return
  pressedRecord = record
  cardLongPress.start(event.clientX, event.clientY)
}
function cardPressMove(event: PointerEvent) {
  cardLongPress.move(event.clientX, event.clientY)
}
function cancelCardPress() {
  cardLongPress.cancel()
  pressedRecord = null
}
/** 长按成功后吞掉本次松手产生的点击，避免同时进入项目详情。 */
function suppressCardClick(event: MouseEvent) {
  if (!cardLongPress.consumeClick()) return
  event.preventDefault()
  event.stopPropagation()
}

/** 点击卡片空白、图标、文字或进度区都进入策划编辑；按钮、链接与菜单保留各自操作。 */
function openProjectEditFromCard(event: MouseEvent, record: ProjectSummary) {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('button, a, .project-card-menu')) return
  void router.push(`/projects/${record.business_id}/edit`)
}

/** 列表删除经确认后调用项目软删除接口；服务端保留历史灵感图和附件引用关系。 */
async function removeProject(item: ProjectSummary) {
  if (deletePromptOpen.value) return
  deletePromptOpen.value = true
  try {
    await ElMessageBox.confirm(t('projects.deleteConfirm'), t('projects.deleteConfirmTitle'), {
      confirmButtonText: t('projects.deleteProject'), cancelButtonText: t('projects.cancel'), type: 'warning',
    })
  } catch { return }
  finally { deletePromptOpen.value = false }
  deletingID.value = item.business_id
  try { await api.deleteProject(item.business_id); ElMessage.success(t('projects.deleteConfirmed')); await loadProjects() }
  catch { ElMessage.error(t('projects.saveError')) }
  finally { deletingID.value = '' }
}

/** 卡片始终显示拍摄内容字段名；有值时追加自定义内容，不再显示“待补充”解释。 */
function cardContent(record: ProjectSummary): string {
  return (record.shooting.content ?? '').trim()
}

/** 拍摄人物独立显示；为空时仍保留字段名，不以“待补充”替代。 */
function cardPerson(record: ProjectSummary): string {
  return record.shooting.person.trim()
}

/** 卡片时间只显示具体时段（北京时间）；为空时保留“时间”字段名，不显示“待定”。 */
function cardTime(record: ProjectSummary): string {
  return shootingTimeRangeLabel(record.shooting, locale.value)
}

/** 卡片第二行展示拍摄地点；保留用户输入的原始文本，不做地址解析或缩写。 */
function cardLocation(record: ProjectSummary): string {
  return record.shooting.location.trim()
}

/** 卡片地点可直接打开地图；精确坐标优先，没有坐标时按地点名称搜索。 */
function cardLocationUrl(record: ProjectSummary): string {
  return shootingNavigationUrl(record.shooting)
}

/** 只有坐标的旧数据也显示可读标签，保证地点链接不会成为空白可点击区域。 */
function cardLocationLabel(record: ProjectSummary): string {
  return cardLocation(record) || (cardLocationUrl(record) ? t('projects.shooting.currentLocation') : '')
}

/** 卡片进度直接来自脚本照片实际完成数；手动全部完成且没有照片时显示满进度便于识别。 */
function progressPercent(record: ProjectSummary): number {
  if (record.shot_total <= 0) return record.shot_status === 'completed' ? 100 : 0
  return Math.min(100, Math.max(0, (record.shot_done / record.shot_total) * 100))
}

/** 卡片左下角完成状态是可点击按钮：勾选时项目与全部脚本照片显示已完成，取消时按实际照片数重算。 */
async function toggleShotCompletion(record: ProjectSummary) {
  if (completionBusyID.value) return
  completionBusyID.value = record.business_id
  try {
    await api.setProjectShotCompletion(record.business_id, { revision: record.revision, completed: record.shot_status !== 'completed' })
    await loadProjects()
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) ElMessage.error(t('projects.shotConflict'))
    else ElMessage.error(t('projects.saveError'))
  } finally {
    completionBusyID.value = ''
  }
}

watch(query, () => {
  resetPage()
  // 输入新关键词即淘汰在途旧查询，避免防抖窗口内旧响应迟到覆盖；250ms 后按新关键词全量重拉。
  loadGeneration += 1
  if (searchTimer) window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => { searchTimer = undefined; void loadProjects() }, 250)
})
/** 状态筛选只作用于本地列表，不重新请求；切换后回到第 1 页。 */
watch(activeShotStatus, () => resetPage())
/** 删除、完成勾选或搜索后列表变短时，把越界页码夹回最后一页。 */
watch(pageCount, count => { if (page.value > count) page.value = count })
onMounted(() => {
  void loadProjects(); void projectUploadLimit().then(value => { maxUploadBytes.value = value })
  window.addEventListener('scroll', cancelCardPress, true)
  // 工作台“新建策划”直达：仅首次进入时消费查询参数，随后去掉参数避免刷新或后退时反复弹窗。
  if (route.query.create === '1') { openCreate(); void router.replace({ path: '/projects' }) }
})
onBeforeUnmount(() => {
  loadGeneration++
  window.removeEventListener('scroll', cancelCardPress, true)
  cancelCardPress()
  if (searchTimer) window.clearTimeout(searchTimer)
  if (coverPreview.value) URL.revokeObjectURL(coverPreview.value)
})
</script>

<template>
  <ContentZoom><main id="main-content" class="projects-main gallery-main">
    <header class="projects-heading">
      <h1>{{ t('projects.title') }}</h1>
    </header>
    <div class="projects-search"><el-input v-model="query" clearable :placeholder="t('projects.searchPlaceholder')" :aria-label="t('projects.search')"><template #prefix><el-icon><Search /></el-icon></template></el-input></div>
    <div class="projects-calendar">
      <ProjectCalendarSearch
        :month="calendarMonth"
        :selected-date="selectedDate"
        :counts="calendarCounts"
        :loading="loading"
        @update:month="changeCalendarMonth"
        @update:selected-date="changeSelectedDate"
      />
    </div>
    <div v-if="selectedDate" class="project-date-filter">
      <button type="button" class="project-date-chip" :aria-label="t('projects.calendar.clearDate', { date: selectedDateLabel })" :title="t('projects.calendar.clearDate', { date: selectedDateLabel })" @click="clearSelectedDate">
        <el-icon aria-hidden="true"><Calendar /></el-icon>
        <span>{{ t('projects.calendar.selectedDate', { date: selectedDateLabel }) }}</span>
        <el-icon aria-hidden="true"><Close /></el-icon>
      </button>
    </div>
    <div class="project-status-filters" role="group" :aria-label="t('projects.filterStatus')">
      <button type="button" class="is-all" :aria-pressed="activeShotStatus === ''" @click="activeShotStatus = ''"><span class="project-status-dot" aria-hidden="true" /><span>{{ t('projects.allStatuses') }}</span><span class="project-status-count">{{ number(allStatusCount) }}</span></button>
      <button v-for="status in shotStatuses" :key="status" type="button" :class="`is-${status}`" :aria-pressed="activeShotStatus === status" @click="activeShotStatus = status"><span class="project-status-dot" aria-hidden="true" /><span>{{ t(`projects.shotStatus.${status}`) }}</span><span class="project-status-count">{{ number(shotStatusCounts[status]) }}</span></button>
    </div>
    <p v-if="truncated" class="project-list-note" role="status">{{ truncatedNotice }}</p>
    <div v-if="loading" class="projects-status" role="status">{{ t('common.loading') }}</div>
    <div v-else-if="failed" class="projects-status projects-error"><p>{{ t('projects.loadError') }}</p><el-button @click="loadProjects">{{ t('common.retry') }}</el-button></div>
    <section v-else-if="records.length" class="projects-grid" :aria-label="t('projects.title')" @click.capture="suppressCardClick">
      <article v-for="record in records" :key="record.business_id" class="project-card" @click="openProjectEditFromCard($event, record)" @pointerdown="cardPressStart($event, record)" @pointermove="cardPressMove" @pointerup="cancelCardPress" @pointercancel="cancelCardPress" @pointerleave="cancelCardPress" @contextmenu.prevent>
        <ProjectCoverImage class="project-card-cover" :storekey="record.cover_image_key" :emoji="record.cover_emoji" :label="record.title" />
        <div class="project-card-body">
        <div class="project-card-head">
          <RouterLink class="project-card-link" :data-shared-transition="record.business_id" :to="`/projects/${record.business_id}/edit`">
            <strong>{{ record.title }}</strong>
          </RouterLink>
          <el-dropdown class="project-card-menu" trigger="click" @command="handleProjectCommand($event, record)">
            <el-button text :loading="deletingID === record.business_id" :aria-label="t('projects.projectActions')"><el-icon><More /></el-icon></el-button>
            <template #dropdown><el-dropdown-menu><el-dropdown-item command="delete"><el-icon><Delete /></el-icon>{{ t('projects.deleteProject') }}</el-dropdown-item></el-dropdown-menu></template>
          </el-dropdown>
        </div>
        <div class="project-card-details project-card-shoot-meta">
          <span class="project-card-detail is-content" :title="[t('projects.card.content'), cardContent(record)].filter(Boolean).join(' ')" :aria-label="[t('projects.card.content'), cardContent(record)].filter(Boolean).join(' ')"><el-icon aria-hidden="true"><Camera /></el-icon><span v-if="cardContent(record)" class="project-card-detail-value">{{ cardContent(record) }}</span></span>
          <span class="project-card-detail is-person" :title="[t('projects.card.person'), cardPerson(record)].filter(Boolean).join(' ')" :aria-label="[t('projects.card.person'), cardPerson(record)].filter(Boolean).join(' ')"><el-icon aria-hidden="true"><User /></el-icon><span v-if="cardPerson(record)" class="project-card-detail-value">{{ cardPerson(record) }}</span></span>
        </div>
        <div class="project-card-details project-card-schedule-meta">
          <span class="project-card-detail is-time" :title="[t('projects.card.time'), cardTime(record)].filter(Boolean).join(' ')" :aria-label="[t('projects.card.time'), cardTime(record)].filter(Boolean).join(' ')"><el-icon aria-hidden="true"><Calendar /></el-icon><span v-if="cardTime(record)" class="project-card-detail-value">{{ cardTime(record) }}</span></span>
          <a v-if="cardLocationLabel(record)" class="project-card-detail is-location is-link" :href="cardLocationUrl(record)" target="_blank" rel="noopener noreferrer" :title="cardLocationLabel(record)" :aria-label="t('projects.navigateToLocation', { location: cardLocationLabel(record) })"><el-icon aria-hidden="true"><Location /></el-icon><span class="project-card-detail-value">{{ cardLocationLabel(record) }}</span></a>
          <span v-else class="project-card-detail is-location" :title="t('projects.card.location')" :aria-label="t('projects.card.location')"><el-icon aria-hidden="true"><Location /></el-icon></span>
        </div>
        <div class="project-card-footer">
          <button type="button" class="project-shot-status" :class="`is-${record.shot_status}`" :aria-pressed="record.shot_status === 'completed'" :aria-label="t('projects.shotCompletionAction')" :title="t('projects.shotCompletionAction')" :disabled="Boolean(completionBusyID)" @click="toggleShotCompletion(record)">
            <el-icon v-if="record.shot_status === 'completed'" aria-hidden="true"><Check /></el-icon>
            <span v-else class="project-shot-status-dot" aria-hidden="true" />
            <span>{{ t(`projects.shotStatus.${record.shot_status}`) }}</span>
          </button>
          <div class="project-progress-row">
            <div class="project-progress-track" role="progressbar" :aria-label="t('projects.shotProgress')" aria-valuemin="0" :aria-valuemax="record.shot_total" :aria-valuenow="record.shot_done">
              <span class="project-progress-fill" :style="{ width: `${progressPercent(record)}%` }" />
            </div>
            <span class="project-progress-count">{{ record.shot_done }}/{{ record.shot_total }}</span>
          </div>
          <RouterLink class="project-card-start" :to="{ name: 'project-preview', params: { id: record.business_id }, query: { mode: 'preview' } }" :aria-label="t('projects.shootingMode')"><el-icon><VideoCamera /></el-icon><span>{{ t('projects.shootingMode') }}</span></RouterLink>
        </div>
        </div>
      </article>
    </section>
    <section v-else class="projects-empty" :class="{ 'projects-filter-empty': projectFiltersActive }">
      <el-icon><Files /></el-icon>
      <h2>{{ projectFilteredEmptyTitle }}</h2>
      <el-button v-if="projectFiltersActive" @click="clearProjectFilters">{{ t('projects.clearFilters') }}</el-button>
    </section>
    <div v-if="total > pageSize" class="projects-pagination">
      <el-button :icon="ArrowLeft" :title="t('projects.viewer.previous')" :aria-label="t('projects.viewer.previous')" :disabled="loading || currentPage <= 1" @click="goToPage(currentPage - 1)" /><span>{{ currentPage }} / {{ pageCount }}</span><el-button :icon="ArrowRight" :title="t('projects.viewer.next')" :aria-label="t('projects.viewer.next')" :disabled="loading || currentPage >= pageCount" @click="goToPage(currentPage + 1)" />
    </div>
  </main></ContentZoom>

  <el-dialog v-model="dialogOpen" class="project-create-dialog" top="5vh" width="min(680px, calc(100vw - 24px))" :title="t('projects.createTitle')" destroy-on-close>
    <el-form label-position="top" @submit.prevent="createProject">
      <el-form-item :label="t('projects.titleLabel')" required><el-input v-model="title" maxlength="120" show-word-limit autofocus :placeholder="t('projects.titlePlaceholder')" @keyup.enter="createProject" /></el-form-item>
      <ProjectShootingFields v-model="shooting" :read-only="saving" :error="shootingError" :supports-card-details="supportsProjectCardDetails" compact />
      <p v-if="schedulePreview" class="auto-schedule-preview"><el-icon><Calendar /></el-icon><span>{{ t('projects.shooting.schedulePreview') }}</span><strong>{{ schedulePreview }}</strong></p>
      <el-form-item><template #label><span>{{ t('projects.coverLabel') }}</span><small class="project-cover-optional">{{ t('projects.coverOptional') }}</small></template>
        <div class="project-cover-select">
          <img v-if="coverPreview" :src="coverPreview" alt="" />
          <span v-else class="project-cover-emoji">{{ coverEmoji }}</span>
          <div><el-button :icon="UploadFilled" :loading="coverLoading" @click="fileInput?.click()">{{ coverKey ? t('projects.changeCover') : t('projects.chooseCover') }}</el-button><el-button v-if="coverKey" text @click="removeCover">{{ t('common.remove') }}</el-button></div>
        </div>
        <input ref="fileInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/gif" @change="selectCover" />
      </el-form-item>
    </el-form>
    <template #footer><el-button @click="dialogOpen = false">{{ t('projects.cancel') }}</el-button><el-button type="primary" :loading="saving" :disabled="!title.trim() || coverLoading" @click="createProject">{{ t('projects.create') }}</el-button></template>
  </el-dialog>
</template>

<style scoped>
/* 项目列表使用白底、黑色文字、蓝色图标与白色圆角卡片；状态语义保持现有流程。 */
.projects-main { min-height: 100svh; padding-top: 24px; padding-bottom: 84px; }
.projects-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 10px; }
.projects-heading h1 { margin: 0; color: var(--ink); font-size: clamp(28px, 3vw, 36px); font-weight: 700; letter-spacing: -.03em; line-height: 1.12; }
.projects-search { max-width: 520px; margin: 0 0 8px; }
.projects-search :deep(.el-input__wrapper) { min-height: 40px; padding: 1px 14px; border-radius: 18px !important; background: var(--surface) !important; box-shadow: var(--soft-shadow) !important; }
.projects-search :deep(.el-input__inner) { height: 32px; font-size: 12.5px; }
.projects-search :deep(.el-input__prefix) { font-size: 15px; }
/* 日历位于标题区之后、状态筛选之前；与灵感库日历同款圆角卡片，仅页面外层控制上下间距。 */
.projects-calendar { margin: 0 0 6px; }
.project-date-filter { display: flex; margin: 0 0 6px; }
.project-date-chip { display: inline-flex; min-height: 30px; max-width: 100%; align-items: center; gap: 6px; padding: 0 10px; border: 1px solid color-mix(in srgb, var(--accent) 36%, var(--line)); border-radius: 999px; background: var(--accent-soft); color: var(--accent); font: inherit; font-size: 12px; font-weight: 600; line-height: 1.2; cursor: pointer; transition: background-color .18s ease, border-color .18s ease; }
.project-date-chip:hover { border-color: color-mix(in srgb, var(--accent) 52%, var(--line)); background: color-mix(in srgb, var(--accent) 16%, var(--surface)); }
.project-date-chip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project-date-chip .el-icon { flex: 0 0 auto; font-size: 15px; }
.project-date-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.project-list-note { margin: -4px 0 8px; color: var(--muted); font-size: 11px; line-height: 1.35; }
.project-status-filters { display: flex; width: min(100%, 460px); min-height: 38px; align-items: center; gap: 2px; margin: 0 0 10px; padding: 3px; border: 0; border-radius: 18px; background: var(--surface-soft); }
.project-status-filters button { --status-tone: var(--accent); position: relative; display: inline-flex; flex: 1 1 0; min-width: 0; min-height: 32px; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; border: 0; border-radius: 14px; background: transparent; color: var(--muted); font: inherit; font-size: 12px; font-weight: 600; line-height: 1; white-space: nowrap; cursor: pointer; transition: color .18s ease, background-color .18s ease, box-shadow .18s ease; }
.project-status-filters button:first-child { padding-left: 10px; }
.project-status-filters button:hover { color: var(--ink); }
.project-status-filters button[aria-pressed=true] { color: var(--ink); font-weight: 700; background: var(--surface); box-shadow: 0 4px 12px rgb(76 85 148 / 10%); }
.project-status-filters button[aria-pressed=true]::after { content: none; }
.project-status-filters button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.project-status-dot { flex: 0 0 auto; width: 9px; height: 9px; border-radius: 50%; background: var(--status-tone); filter: saturate(1.65) brightness(1.16); opacity: .94; }
.project-status-filters button[aria-pressed=true] .project-status-dot { opacity: 1; }
.project-status-count { flex: 0 0 auto; color: color-mix(in srgb, var(--status-tone) 72%, var(--ink)); font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1; }
.project-status-filters button[aria-pressed=true] .project-status-count { color: var(--status-tone); font-weight: 700; }
.project-status-filters .is-unfinished { --status-tone: var(--danger); }
.project-status-filters .is-in_progress { --status-tone: var(--warning); }
.project-status-filters .is-completed { --status-tone: var(--success); }
.projects-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
.project-card { display: flex; min-width: 0; flex-direction: row; align-items: flex-start; gap: 14px; padding: 14px; border: 1px solid transparent; border-radius: var(--radius-card); background: var(--surface); box-shadow: var(--shadow); cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; transition: box-shadow .2s ease, transform .2s ease; }
.project-card:hover { box-shadow: 0 16px 40px rgb(76 85 148 / 12%), 0 3px 8px rgb(76 85 148 / 5%); }
.project-card :deep(.project-cover-image) { width: 74px; height: 74px; flex-basis: 74px; border-radius: 18px; font-size: 34px; }
.project-card-body { display: flex; min-width: 0; flex: 1 1 auto; flex-direction: column; }
.project-card-head { display: flex; min-width: 0; min-height: 16px; align-items: center; gap: 4px; }
.project-card-link { display: flex; min-width: 0; flex: 1; align-items: center; color: inherit; text-decoration: none; }
.project-card-link strong { min-width: 0; overflow: hidden; color: var(--ink); font-size: 14.5px; font-weight: 600; line-height: 1.2; letter-spacing: -.02em; text-overflow: ellipsis; white-space: nowrap; }
.project-card-menu { flex: 0 0 auto; align-self: center; margin: -7px -6px -7px 0; }
.project-card-menu :deep(.el-button) { width: 32px; height: 32px; min-width: 32px; min-height: 32px; border-radius: 50%; color: var(--accent); }
.project-card-menu :deep(.el-button:hover) { background: var(--accent-soft); color: var(--accent-hover); }
.project-card-details { display: grid; min-width: 0; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: 1px 14px; margin-top: 2px; color: var(--muted); font-size: 11px; line-height: 1.25; }
.project-card-detail { display: inline-flex; min-width: 0; align-items: center; gap: 4px; }
.project-card-detail > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project-card-detail-value { flex: 0 1 auto; color: var(--ink-soft); }
.project-card-detail .el-icon { flex: 0 0 auto; font-size: 12px; }
.project-card-schedule-meta { margin-top: 3px; }
.project-card-detail.is-link { color: var(--muted); text-decoration: none; transition: color .18s ease; }
.project-card-detail.is-link:hover { color: var(--accent); }
.project-card-detail.is-link:focus-visible { border-radius: 4px; outline: 2px solid var(--accent); outline-offset: 3px; }
.project-card-footer { display: flex; min-height: 24px; align-items: center; gap: 6px; margin-top: 3px; }
.project-progress-row { display: flex; min-width: 40px; flex: 1 1 48px; align-items: center; gap: 6px; margin: 0; }
.project-progress-track { position: relative; height: 3px; flex: 1; overflow: hidden; border-radius: 999px; background: var(--surface-muted); }
.project-progress-fill { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .3s var(--ease-spring); }
.project-progress-count { flex: 0 0 auto; color: var(--muted); font-size: 9.5px; font-variant-numeric: tabular-nums; }
.project-shot-status { display: inline-flex; flex: 0 0 auto; min-height: 24px; align-items: center; gap: 4px; padding: 0 6px 0 5px; border: 0; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); font: inherit; font-size: 10.5px; font-weight: 600; line-height: 1; cursor: pointer; }
.project-shot-status.is-unfinished { color: var(--danger); }
.project-shot-status.is-in_progress { color: var(--warning); }
.project-shot-status.is-completed { color: var(--success); }
.project-shot-status:disabled { cursor: wait; opacity: .58; }
.project-shot-status:focus-visible { border-radius: 6px; outline: 2px solid var(--accent); outline-offset: 2px; }
.project-shot-status .el-icon { font-size: 12px; }
.project-shot-status-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.project-card-start { display: inline-flex; flex: 0 0 auto; min-height: 24px; align-items: center; gap: 3px; margin-left: auto; padding: 0 1px; color: var(--accent); font-size: 11px; font-weight: 600; letter-spacing: -.01em; text-decoration: none; }
.project-card-start .el-icon { font-size: 13px; }
.project-card-start:hover { color: var(--accent-hover); }
.project-card-start:focus-visible { border-radius: 6px; outline: 2px solid var(--accent); outline-offset: 4px; }
.projects-status, .projects-empty { display: grid; min-height: 220px; justify-items: center; align-content: center; gap: 12px; color: var(--muted); text-align: center; }
.projects-error p, .projects-empty p { margin: 0; }
.projects-empty > .el-icon { font-size: 36px; color: var(--accent); }
.projects-empty h2 { margin: 0; color: var(--ink); font-size: 18px; }
.projects-pagination { display: flex; justify-content: center; align-items: center; gap: 16px; margin-top: 24px; color: var(--muted); }
.project-cover-optional { display: block; margin-top: 3px; color: var(--muted); font-size: 12px; font-weight: 400; }
:global(.project-create-dialog .el-dialog__body) { max-height: calc(100svh - 190px); overflow-y: auto; overscroll-behavior: contain; }
.auto-schedule-preview { display: flex; align-items: center; gap: 8px; margin: -2px 0 20px; padding: 10px 12px; border-radius: 8px; background: var(--surface-muted); color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.auto-schedule-preview .el-icon { flex: 0 0 auto; color: var(--accent); }
.auto-schedule-preview strong { color: var(--ink); font-weight: 500; }
.project-cover-select { display: flex; min-height: 92px; align-items: center; gap: 16px; }
.project-cover-select > img, .project-cover-emoji { display: grid; width: 74px; height: 74px; place-items: center; border-radius: var(--radius-control); background: var(--surface-muted); object-fit: cover; font-size: 36px; }
.project-cover-select > div { display: flex; flex-wrap: wrap; gap: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); }
@media (max-width: 768px) {
  .projects-main { padding-top: 14px; padding-bottom: 84px; }
  /* 标题与左上菜单同一行水平居中；顶部不再保留搜索/新建图标，长标题省略。 */
  .projects-heading { position: relative; }
  .projects-heading h1 { position: absolute; top: 50%; left: 50%; max-width: calc(100% - 96px); overflow: hidden; font-size: 26px; text-overflow: ellipsis; white-space: nowrap; transform: translate(-50%, -50%); }
  .projects-heading { margin-bottom: 6px; }
  .projects-search { margin: 0 0 6px; }
  .projects-search :deep(.el-input__wrapper) { min-height: 38px; padding: 1px 12px; border-radius: 17px !important; }
  .projects-search :deep(.el-input__inner) { height: 34px; font-size: 12.5px; }
  .projects-calendar { margin: 0 0 6px; }
  .project-date-filter { margin: 0 0 6px; }
  .project-date-chip { min-height: 28px; padding: 0 10px; }
  .project-status-filters { width: 100%; margin: 0 0 10px; }
  .project-status-filters button { flex: 1 1 0; min-height: 32px; gap: 4px; padding: 0 4px; font-size: 11.5px; }
  .project-status-filters button:first-child { padding-left: 4px; }
  /* 项目卡改为参考图式单列：左侧封面，右侧标题/信息/进度与开始拍摄。 */
  .projects-grid { grid-template-columns: 1fr; gap: 12px; }
  .project-card { padding: 12px; gap: 12px; border-radius: var(--radius-card); }
  .project-card :deep(.project-cover-image) { width: 68px; height: 68px; flex-basis: 68px; border-radius: 16px; font-size: 31px; }
  .project-card-head { min-height: 20px; gap: 2px; }
  .project-card-link strong { font-size: 15.5px; line-height: 1.25; }
  .project-card-menu { margin: -8px -6px -8px 0; }
  .project-card-menu :deep(.el-button) { width: 44px; height: 44px; min-width: 44px; min-height: 44px; }
  .project-card-details { gap: 2px 12px; margin-top: 4px; font-size: 11px; line-height: 1.3; }
  .project-card-schedule-meta { margin-top: 2px; }
  .project-card-detail { gap: 3px; }
  .project-card-detail .el-icon { font-size: 11px; }
  .project-card-footer { min-height: 24px; gap: 6px; margin-top: 6px; }
  .project-progress-row { gap: 4px; }
  .project-progress-count { font-size: 9px; }
  .project-shot-status { min-height: 22px; gap: 3px; padding: 0 6px 0 5px; font-size: 10px; }
  .project-shot-status .el-icon { font-size: 12px; }
  .project-card-start { min-height: 22px; gap: 3px; font-size: 10.5px; }
  .project-card-start .el-icon { font-size: 13px; }
}
@media (max-width: 380px) {
  /* 320px 英文筛选标签较长，收紧字号、图标与内边距，保持四个状态在同一行且不重叠。 */
  .project-status-filters button { gap: 2px; padding: 0 1px; font-size: 10px; }
  .project-status-filters button:first-child { padding-left: 2px; }
  .project-status-dot { width: 8px; height: 8px; }
  .project-status-count { font-size: 8px; }
  .project-card-details { gap: 1px 8px; font-size: 10.5px; }
  .project-card-footer { gap: 5px; }
}
@media (max-width: 768px) { .projects-pagination :deep(.el-button) { min-width: 44px; min-height: 44px; } }
@media (max-width: 768px) { :global(.project-create-dialog .el-dialog__body) { max-height: calc(100svh - 270px); } }
</style>
