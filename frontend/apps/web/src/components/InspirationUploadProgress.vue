<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Clock, Picture, RefreshRight, Upload, WarningFilled } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import InspirationUploadPreview from './InspirationUploadPreview.vue'
import {
  dismissFinishedInspirationUploads, inspirationUploadState, isInspirationUploadInProgress,
  enqueueInspirationFiles, pinInspirationUploadResults, retryFailedInspirationUploads,
  retryInspirationUploadItem, retryStoredFailedUpload, unpinInspirationUploadResults,
} from '../inspiration-upload/uploadStore'
import { inspirationUploadHistoryState, type InspirationUploadHistoryRecord } from '../inspiration-upload/uploadHistory'
import type { InspirationUploadItem } from '../inspiration-upload/uploadQueue'

const { t, locale } = useI18n()
const open = ref(false)
/** 抽屉打开期间固定当前结果，避免用户正在查看详情时完成态被自动清理。 */
let pinned = false
const items = computed(() => inspirationUploadState.items)
const previewableItems = computed(() => items.value.filter(item => Boolean(item.previewUrl)))
const previewID = ref<number | null>(null)
const retryingHistoryID = ref('')
const reselectInput = ref<HTMLInputElement | null>(null)
const activeItems = computed(() => items.value.filter(isInspirationUploadInProgress))
const doneCount = computed(() => items.value.filter(item => item.stage === 'done').length)
const failedCount = computed(() => items.value.filter(item => item.stage === 'failed').length)
const totalCount = computed(() => items.value.length)
const pendingCount = computed(() => totalCount.value - doneCount.value - failedCount.value)
const busy = computed(() => activeItems.value.length > 0)
const currentFinishedCount = computed(() => doneCount.value + failedCount.value)
const historyRecords = computed(() => inspirationUploadHistoryState.records)
const historyDoneCount = computed(() => historyRecords.value.filter(record => record.status === 'done').length)
const historyFailedCount = computed(() => historyRecords.value.filter(record => record.status === 'failed').length)
const historyTotalCount = computed(() => historyRecords.value.length)
const percentage = computed(() => totalCount.value ? Math.round((doneCount.value / totalCount.value) * 100) : 0)
const progressStatus = computed(() => {
  if (!busy.value && failedCount.value) return 'exception'
  if (!busy.value && totalCount.value > 0 && doneCount.value === totalCount.value) return 'success'
  return undefined
})
const activeSummary = computed(() => failedCount.value
  ? t('inspirationUpload.panelSummaryFailed', { failed: failedCount.value, done: doneCount.value })
  : t('inspirationUpload.panelSummaryActive', { done: doneCount.value, total: totalCount.value }))
const triggerState = computed(() => busy.value ? 'uploading' : failedCount.value ? 'failed' : 'history')
const triggerLabel = computed(() => {
  if (busy.value) return t('inspirationUpload.progressButtonActive', { done: doneCount.value, total: totalCount.value })
  if (failedCount.value) return t('inspirationUpload.progressButtonFailed', { count: failedCount.value })
  return historyTotalCount.value
    ? t('inspirationUpload.historyButtonLabelWithCount', { count: historyTotalCount.value })
    : t('inspirationUpload.historyButtonLabel')
})

watch(open, visible => {
  if (!visible) previewID.value = null
  if (visible && !pinned) {
    pinInspirationUploadResults()
    pinned = true
  } else if (!visible && pinned) {
    unpinInspirationUploadResults()
    pinned = false
  }
})
onBeforeUnmount(() => {
  if (pinned) unpinInspirationUploadResults()
})

/** 按阶段显示当前语言状态；失败项显示已映射的错误，不展示服务端内部信息。 */
function stageText(item: InspirationUploadItem): string {
  if (item.stage === 'preparing') return t('inspirationUpload.preparingPreview')
  if (item.stage === 'ready') return t('inspirationUpload.ready')
  if (item.stage === 'uploading') return item.progressLabel || t('inspirationUpload.uploadingOriginal')
  if (item.stage === 'done') return item.progressLabel || t('inspirationUpload.uploaded')
  return item.error || t('inspirationUpload.uploadFailed')
}

/** 历史失败记录显示已映射的错误；成功记录只显示已保存，不重复保存原始文件信息。 */
function historyStatusText(record: InspirationUploadHistoryRecord): string {
  if (record.status === 'done') return t('inspirationUpload.uploaded')
  const translated = t(record.errorKey || 'inspirationUpload.uploadFailed')
  return translated === record.errorKey ? t('inspirationUpload.uploadFailed') : translated
}

/** 最近一个月记录按当前语言显示日期与时间，不使用固定格式或写死时区。 */
function formatHistoryTime(finishedAt: number): string {
  try {
    return new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(finishedAt))
  } catch { return '' }
}

/** 只有本次会话仍持有失败文件时才能重试；刷新后的历史失败记录保持只读。 */
function currentFailedItem(recordId: string): InspirationUploadItem | undefined {
  const item = currentItemForRecord(recordId)
  return item?.stage === 'failed' ? item : undefined
}

/** 当前会话仍保留文件与预览的条目；刷新后的历史记录没有可预览文件。 */
function currentItemForRecord(recordId: string): InspirationUploadItem | undefined {
  return items.value.find(item => item.historyId === recordId)
}

/** 打开单张预览；预览内部可继续左右滑动切换当前所有可选图片。 */
function openPreview(item: InspirationUploadItem | undefined): void {
  if (item?.previewUrl) previewID.value = item.id
}

function openAllPreview(): void {
  openPreview(previewableItems.value[0])
}

function previewRecord(record: InspirationUploadHistoryRecord): void {
  openPreview(currentItemForRecord(record.id))
}

function canRetryRecord(record: InspirationUploadHistoryRecord): boolean {
  return Boolean(currentFailedItem(record.id))
}

function retryRecord(record: InspirationUploadHistoryRecord): void {
  const item = currentFailedItem(record.id)
  if (item) retryInspirationUploadItem(item.id)
}

/** 已保存失败原图的历史记录直接重新上传，不打开图片选择器。 */
function canRetryStoredRecord(record: InspirationUploadHistoryRecord): boolean {
  return record.status === 'failed' && record.fileStored === true && !currentItemForRecord(record.id)
}

async function retryStoredRecord(record: InspirationUploadHistoryRecord): Promise<void> {
  if (retryingHistoryID.value) return
  retryingHistoryID.value = record.id
  try {
    const result = await retryStoredFailedUpload(record.id)
    if (result === 'missing') ElMessage.warning(t('inspirationUpload.retryFileMissing'))
  } finally {
    retryingHistoryID.value = ''
  }
}

function retryAll(): void {
  retryFailedInspirationUploads()
}

/** 历史失败记录不保留原文件，只能让用户从相册重新选择同名或其它照片再上传。 */
function reselectHistory(record: InspirationUploadHistoryRecord): void {
  void record
  reselectInput.value?.click()
}

function onReselectFiles(event: Event): void {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length) enqueueInspirationFiles(files)
}

function clearFinished(): void {
  dismissFinishedInspirationUploads()
}
</script>

<template>
  <button
    class="upload-progress-trigger"
    :class="`is-${triggerState}`"
    type="button"
    :aria-label="triggerLabel"
    :title="triggerLabel"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="open = true"
  >
    <el-icon class="upload-progress-icon" aria-hidden="true">
      <WarningFilled v-if="failedCount" />
      <Upload v-else-if="busy" />
      <Clock v-else />
    </el-icon>
    <span v-if="failedCount" class="upload-progress-text">{{ t('inspirationUpload.failedShort', { count: failedCount }) }}</span>
    <span v-else-if="busy" class="upload-progress-text">{{ doneCount }}/{{ totalCount }}</span>
  </button>

  <el-drawer
    v-model="open"
    class="upload-progress-drawer"
    direction="rtl"
    size="min(400px, 100vw)"
    :title="t('inspirationUpload.panelTitle')"
    append-to-body
  >
    <div class="upload-progress-panel">
      <div v-if="previewableItems.length" class="upload-progress-preview-entry">
        <el-button plain @click="openAllPreview">
          <el-icon aria-hidden="true"><Picture /></el-icon>{{ t('inspirationUpload.browseImages', { count: previewableItems.length }) }}
        </el-button>
      </div>

      <section v-if="busy" class="upload-progress-summary" role="status" aria-live="polite">
        <p>{{ activeSummary }}</p>
        <el-progress :percentage="percentage" :status="progressStatus" :show-text="false" :stroke-width="6" />
        <div class="upload-progress-counts">
          <span>{{ t('inspirationUpload.countDone', { count: doneCount }) }}</span>
          <span v-if="pendingCount">{{ t('inspirationUpload.countUploading', { count: pendingCount }) }}</span>
          <span v-if="failedCount" class="is-failed">{{ t('inspirationUpload.countFailed', { count: failedCount }) }}</span>
        </div>
      </section>

      <section v-if="activeItems.length" class="upload-progress-section">
        <header class="upload-progress-section-head"><h3>{{ t('inspirationUpload.activeSection') }}</h3></header>
        <ul class="upload-progress-list" :aria-label="t('inspirationUpload.panelListLabel')">
          <li v-for="item in activeItems" :key="item.id" class="upload-progress-item" :class="`is-${item.stage}`">
            <button v-if="item.previewUrl" type="button" class="upload-progress-thumb is-button" :aria-label="t('inspirationUpload.viewImage', { name: item.file.name })" @click="openPreview(item)">
              <img :src="item.previewUrl" alt="" />
            </button>
            <div v-else class="upload-progress-thumb"><el-icon aria-hidden="true"><Upload /></el-icon></div>
            <div class="upload-progress-copy">
              <strong :title="item.file.name">{{ item.file.name }}</strong>
              <span :class="{ 'is-pending': item.stage === 'uploading' }" role="status">{{ stageText(item) }}</span>
            </div>
          </li>
        </ul>
      </section>

      <section class="upload-progress-section">
        <header class="upload-progress-section-head">
          <h3>{{ t('inspirationUpload.historySection') }}</h3>
          <span v-if="historyTotalCount">{{ t('inspirationUpload.historySummary', { done: historyDoneCount, failed: historyFailedCount }) }}</span>
        </header>
        <ul v-if="historyRecords.length" class="upload-progress-list" :aria-label="t('inspirationUpload.historyListLabel')">
          <li v-for="record in historyRecords" :key="record.id" class="upload-progress-item" :class="`is-${record.status}`">
            <div class="upload-progress-history-icon" :class="`is-${record.status}`" aria-hidden="true">
              <el-icon><Check v-if="record.status === 'done'" /><WarningFilled v-else /></el-icon>
            </div>
            <div class="upload-progress-copy">
              <strong :title="record.fileName">{{ record.fileName }}</strong>
              <span :class="{ 'is-error': record.status === 'failed', 'is-done': record.status === 'done' }">{{ historyStatusText(record) }}</span>
              <time class="upload-progress-time" :datetime="new Date(record.finishedAt).toISOString()">{{ formatHistoryTime(record.finishedAt) }}</time>
            </div>
            <el-button
              v-if="currentItemForRecord(record.id)?.previewUrl"
              class="upload-progress-preview"
              text
              circle
              :aria-label="t('inspirationUpload.viewImage', { name: record.fileName })"
              :title="t('inspirationUpload.viewImage', { name: record.fileName })"
              @click="previewRecord(record)"
            >
              <el-icon aria-hidden="true"><Picture /></el-icon>
            </el-button>
            <el-button
              v-if="canRetryRecord(record)"
              class="upload-progress-retry"
              text
              :aria-label="t('inspirationUpload.retryItem', { name: record.fileName })"
              :title="t('inspirationUpload.retryItem', { name: record.fileName })"
              @click="retryRecord(record)"
            >
              <el-icon aria-hidden="true"><RefreshRight /></el-icon><span>{{ t('inspirationUpload.retryImage') }}</span>
            </el-button>
            <el-button
              v-else-if="canRetryStoredRecord(record)"
              class="upload-progress-retry upload-progress-retry-stored"
              text
              :loading="retryingHistoryID === record.id"
              :aria-label="t('inspirationUpload.retryItem', { name: record.fileName })"
              :title="t('inspirationUpload.retryItem', { name: record.fileName })"
              @click="retryStoredRecord(record)"
            >
              <el-icon aria-hidden="true"><RefreshRight /></el-icon><span>{{ t('inspirationUpload.retryImage') }}</span>
            </el-button>
            <el-button
              v-else-if="record.status === 'failed'"
              class="upload-progress-reselect"
              text
              :aria-label="t('inspirationUpload.reselectItem', { name: record.fileName })"
              :title="t('inspirationUpload.reselectItem', { name: record.fileName })"
              @click="reselectHistory(record)"
            >
              <el-icon aria-hidden="true"><RefreshRight /></el-icon><span>{{ t('inspirationUpload.reselectImage') }}</span>
            </el-button>
          </li>
        </ul>
        <div v-else class="upload-progress-empty">
          <el-icon aria-hidden="true"><Clock /></el-icon>
          <p>{{ t('inspirationUpload.historyEmpty') }}</p>
        </div>
      </section>

      <footer v-if="currentFinishedCount" class="upload-progress-actions">
        <el-button v-if="failedCount" type="primary" @click="retryAll">{{ t('inspirationUpload.retryFailed') }}</el-button>
        <el-button @click="clearFinished">{{ t('inspirationUpload.clearFinished') }}</el-button>
      </footer>
      <input ref="reselectInput" class="upload-progress-reselect-input" type="file" accept="image/*,.heic,.heif" multiple aria-hidden="true" tabindex="-1" @change="onReselectFiles" />
    </div>
  </el-drawer>
  <InspirationUploadPreview v-if="previewID !== null" :items="previewableItems" :start-id="previewID" @close="previewID = null" />
</template>

<style scoped>
.upload-progress-trigger { position: fixed; z-index: 43; top: calc(env(safe-area-inset-top) + 4px); right: 8px; display: inline-flex; min-width: 44px; height: 44px; align-items: center; justify-content: center; gap: 4px; padding: 0 8px; border: 0; border-radius: 14px; background: transparent; color: var(--ink-soft); font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.upload-progress-trigger:hover { background: var(--surface-soft); color: var(--accent); }
.upload-progress-trigger:focus-visible { background: var(--surface-soft); color: var(--accent); outline: 2px solid var(--focus); outline-offset: 2px; }
.upload-progress-trigger.is-uploading .upload-progress-icon { color: var(--accent); }
.upload-progress-trigger.is-history .upload-progress-icon { color: var(--ink-soft); }
.upload-progress-trigger.is-failed { color: var(--danger); }
.upload-progress-icon { flex: 0 0 auto; font-size: 20px; }
.upload-progress-text { font-weight: 600; line-height: 1; white-space: nowrap; }
.upload-progress-panel { display: flex; min-height: 100%; flex-direction: column; gap: 16px; }
.upload-progress-preview-entry { display: flex; justify-content: flex-start; }
.upload-progress-preview-entry :deep(.el-button) { min-height: 38px; margin: 0; }
.upload-progress-summary { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: var(--radius-control, 12px); background: var(--surface-soft); }
.upload-progress-summary p { margin: 0; color: var(--ink); font-size: 14px; font-weight: 500; line-height: 1.5; }
.upload-progress-counts { display: flex; flex-wrap: wrap; gap: 6px 14px; color: var(--ink-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
.upload-progress-counts .is-failed { color: var(--danger); }
.upload-progress-section { display: grid; gap: 8px; }
.upload-progress-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 12px; }
.upload-progress-section-head h3 { margin: 0; color: var(--ink); font-size: 13px; font-weight: 600; }
.upload-progress-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.upload-progress-item { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.upload-progress-item.is-failed { border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); }
.upload-progress-thumb { display: grid; width: 42px; height: 42px; flex: 0 0 auto; place-items: center; overflow: hidden; border-radius: 8px; background: var(--surface-soft); color: var(--muted); font-size: 18px; }
.upload-progress-thumb.is-button { padding: 0; border: 0; font: inherit; cursor: zoom-in; }
.upload-progress-thumb.is-button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.upload-progress-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.upload-progress-history-icon { display: grid; width: 42px; height: 42px; flex: 0 0 auto; place-items: center; border-radius: 10px; background: var(--surface-soft); color: var(--muted); font-size: 19px; }
.upload-progress-history-icon.is-done { background: color-mix(in srgb, var(--success) 12%, var(--surface)); color: var(--success); }
.upload-progress-history-icon.is-failed { background: color-mix(in srgb, var(--danger) 10%, var(--surface)); color: var(--danger); }
.upload-progress-copy { display: grid; min-width: 0; flex: 1 1 auto; gap: 3px; }
.upload-progress-copy strong { overflow: hidden; color: var(--ink); font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.upload-progress-copy span { overflow-wrap: anywhere; color: var(--ink-soft); font-size: 12px; line-height: 1.45; }
.upload-progress-copy span.is-pending { color: var(--ink-soft); }
.upload-progress-copy span.is-done { color: var(--success); }
.upload-progress-copy span.is-error { color: var(--danger); }
.upload-progress-time { color: var(--muted); font-size: 11px; line-height: 1.3; }
.upload-progress-retry { flex: 0 0 auto; margin: 0; color: var(--danger); }
.upload-progress-preview { flex: 0 0 auto; color: var(--ink-soft); }
.upload-progress-retry :deep(.el-icon), .upload-progress-reselect :deep(.el-icon) { margin-right: 4px; }
.upload-progress-reselect { flex: 0 0 auto; margin: 0; color: var(--accent); }
.upload-progress-reselect-input { display: none; }
.upload-progress-empty { display: grid; justify-items: center; gap: 8px; padding: 28px 12px; color: var(--muted); font-size: 12px; text-align: center; }
.upload-progress-empty .el-icon { font-size: 24px; opacity: .7; }
.upload-progress-empty p { margin: 0; }
.upload-progress-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto; padding-top: 12px; border-top: 1px solid var(--line); }
.upload-progress-actions :deep(.el-button) { min-height: 40px; margin: 0; }
@media (min-width: 769px) {
  /* 桌面端位于右上角消息按钮左侧，保持与消息入口 8px 间距。 */
  .upload-progress-trigger { top: 2px; right: 60px; }
}
@media (prefers-reduced-motion: reduce) {
  .upload-progress-trigger { transition: none; }
}
</style>
