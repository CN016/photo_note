<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, RefreshRight, Upload, WarningFilled } from '@element-plus/icons-vue'
import {
  dismissFinishedInspirationUploads, inspirationUploadState, isInspirationUploadInProgress,
  pinInspirationUploadResults, retryFailedInspirationUploads, retryInspirationUploadItem, unpinInspirationUploadResults,
} from '../inspiration-upload/uploadStore'
import type { InspirationUploadItem } from '../inspiration-upload/uploadQueue'

const { t } = useI18n()
const open = ref(false)
/** 抽屉打开期间固定结果，避免用户正在查看详情时完成态被自动清理。 */
let pinned = false
const items = computed(() => inspirationUploadState.items)
const totalCount = computed(() => items.value.length)
const doneCount = computed(() => items.value.filter(item => item.stage === 'done').length)
const failedCount = computed(() => items.value.filter(item => item.stage === 'failed').length)
const pendingCount = computed(() => totalCount.value - doneCount.value - failedCount.value)
const busy = computed(() => items.value.some(isInspirationUploadInProgress))
const percentage = computed(() => totalCount.value ? Math.round((doneCount.value / totalCount.value) * 100) : 0)
const triggerState = computed(() => failedCount.value ? 'failed' : busy.value ? 'uploading' : 'done')
const triggerLabel = computed(() => {
  if (failedCount.value) return t('inspirationUpload.progressButtonFailed', { count: failedCount.value })
  if (busy.value) return t('inspirationUpload.progressButtonActive', { done: doneCount.value, total: totalCount.value })
  return t('inspirationUpload.progressButtonDone', { count: totalCount.value })
})
const summary = computed(() => {
  if (busy.value) return t('inspirationUpload.panelSummaryActive', { done: doneCount.value, total: totalCount.value })
  if (failedCount.value) return t('inspirationUpload.panelSummaryFailed', { failed: failedCount.value, done: doneCount.value })
  return t('inspirationUpload.panelSummaryDone', { count: doneCount.value })
})
const progressStatus = computed(() => {
  if (!busy.value && failedCount.value) return 'exception'
  if (!busy.value && totalCount.value > 0 && doneCount.value === totalCount.value) return 'success'
  return undefined
})

/** 条目完成后自动清理会让列表为空；此时关闭抽屉，避免展示空面板。 */
watch(totalCount, count => { if (!count) open.value = false })
watch(open, visible => {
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

function retryItem(item: InspirationUploadItem): void {
  retryInspirationUploadItem(item.id)
}

function retryAll(): void {
  retryFailedInspirationUploads()
}

function clearFinished(): void {
  dismissFinishedInspirationUploads()
}
</script>

<template>
  <button
    v-if="totalCount"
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
      <Check v-else-if="!busy" />
      <Upload v-else />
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
      <section class="upload-progress-summary" role="status" aria-live="polite">
        <p>{{ summary }}</p>
        <el-progress :percentage="percentage" :status="progressStatus" :show-text="false" :stroke-width="6" />
        <div class="upload-progress-counts">
          <span>{{ t('inspirationUpload.countDone', { count: doneCount }) }}</span>
          <span v-if="pendingCount">{{ t('inspirationUpload.countUploading', { count: pendingCount }) }}</span>
          <span v-if="failedCount" class="is-failed">{{ t('inspirationUpload.countFailed', { count: failedCount }) }}</span>
        </div>
      </section>

      <ul class="upload-progress-list" :aria-label="t('inspirationUpload.panelListLabel')">
        <li v-for="item in items" :key="item.id" class="upload-progress-item" :class="`is-${item.stage}`">
          <div class="upload-progress-thumb">
            <img v-if="item.previewUrl" :src="item.previewUrl" alt="" />
            <el-icon v-else aria-hidden="true"><Upload /></el-icon>
          </div>
          <div class="upload-progress-copy">
            <strong :title="item.file.name">{{ item.file.name }}</strong>
            <span :class="{ 'is-error': item.stage === 'failed', 'is-done': item.stage === 'done' }">{{ stageText(item) }}</span>
          </div>
          <el-button
            v-if="item.stage === 'failed'"
            class="upload-progress-retry"
            text
            circle
            :aria-label="t('inspirationUpload.retryItem', { name: item.file.name })"
            :title="t('inspirationUpload.retryItem', { name: item.file.name })"
            @click="retryItem(item)"
          >
            <el-icon aria-hidden="true"><RefreshRight /></el-icon>
          </el-button>
          <el-icon v-else-if="item.stage === 'done'" class="upload-progress-done" aria-hidden="true"><Check /></el-icon>
        </li>
      </ul>

      <footer class="upload-progress-actions">
        <el-button v-if="failedCount" type="primary" @click="retryAll">{{ t('inspirationUpload.retryFailed') }}</el-button>
        <el-button v-if="!busy" @click="clearFinished">{{ t('inspirationUpload.clearFinished') }}</el-button>
      </footer>
    </div>
  </el-drawer>
</template>

<style scoped>
.upload-progress-trigger { position: fixed; z-index: 43; top: calc(env(safe-area-inset-top) + 4px); right: 8px; display: inline-flex; min-width: 44px; height: 44px; align-items: center; justify-content: center; gap: 4px; padding: 0 8px; border: 0; border-radius: 14px; background: transparent; color: var(--ink-soft); font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.upload-progress-trigger:hover { background: var(--surface-soft); color: var(--accent); }
.upload-progress-trigger:focus-visible { background: var(--surface-soft); color: var(--accent); outline: 2px solid var(--focus); outline-offset: 2px; }
.upload-progress-trigger.is-uploading .upload-progress-icon { color: var(--accent); }
.upload-progress-trigger.is-done .upload-progress-icon { color: var(--success); }
.upload-progress-trigger.is-failed { color: var(--danger); }
.upload-progress-icon { flex: 0 0 auto; font-size: 20px; }
.upload-progress-text { font-weight: 600; line-height: 1; white-space: nowrap; }
.upload-progress-panel { display: flex; min-height: 100%; flex-direction: column; gap: 16px; }
.upload-progress-summary { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: var(--radius-control, 12px); background: var(--surface-soft); }
.upload-progress-summary p { margin: 0; color: var(--ink); font-size: 14px; font-weight: 500; line-height: 1.5; }
.upload-progress-counts { display: flex; flex-wrap: wrap; gap: 6px 14px; color: var(--ink-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
.upload-progress-counts .is-failed { color: var(--danger); }
.upload-progress-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.upload-progress-item { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.upload-progress-item.is-failed { border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); }
.upload-progress-thumb { display: grid; width: 42px; height: 42px; flex: 0 0 auto; place-items: center; overflow: hidden; border-radius: 8px; background: var(--surface-soft); color: var(--muted); font-size: 18px; }
.upload-progress-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.upload-progress-copy { display: grid; min-width: 0; flex: 1 1 auto; gap: 3px; }
.upload-progress-copy strong { overflow: hidden; color: var(--ink); font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.upload-progress-copy span { overflow-wrap: anywhere; color: var(--ink-soft); font-size: 12px; line-height: 1.45; }
.upload-progress-copy span.is-done { color: var(--success); }
.upload-progress-copy span.is-error { color: var(--danger); }
.upload-progress-retry { flex: 0 0 auto; color: var(--danger); }
.upload-progress-done { flex: 0 0 auto; color: var(--success); font-size: 19px; }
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
