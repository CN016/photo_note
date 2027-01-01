<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Microphone } from '@element-plus/icons-vue'
import {
  audioAttachmentContentType,
  chooseAudioRecordingMime,
  formatRecordingDuration,
  recordingFileName,
  type ProjectAudioRecording,
} from '../audioRecording'

/** 录音组件只负责采集与本地编码；上传和写入正文由项目页完成，保存失败时保留录音供重试。 */
const props = defineProps<{
  modelValue: boolean
  upload: (recording: ProjectAudioRecording) => Promise<boolean>
}>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
const { t } = useI18n({ useScope: 'global' })
const MAX_RECORDING_MINUTES = 10
const MAX_RECORDING_MS = MAX_RECORDING_MINUTES * 60 * 1000
type RecorderState = 'idle' | 'requesting' | 'recording' | 'paused' | 'saving' | 'error'
const state = ref<RecorderState>('idle')
const elapsedMs = ref(0)
const errorKey = ref('')
const pendingRecording = ref<ProjectAudioRecording | null>(null)
let stream: MediaStream | null = null
let recorder: MediaRecorder | null = null
let chunks: Blob[] = []
let tickTimer: number | undefined
let limitTimer: number | undefined
let segmentStartedAt = 0
let accumulatedMs = 0
let finishWhenStopped = false
let saveInFlight = false
let session = 0

const opened = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})
const active = computed(() => state.value === 'recording' || state.value === 'paused')
const timeLabel = computed(() => formatRecordingDuration(elapsedMs.value))
const statusLabel = computed(() => t(`projects.audioRecorder.${state.value === 'error' ? 'failed' : state.value === 'idle' ? 'requesting' : state.value}`))

function clearTimers(): void {
  if (tickTimer !== undefined) window.clearInterval(tickTimer)
  if (limitTimer !== undefined) window.clearTimeout(limitTimer)
  tickTimer = undefined
  limitTimer = undefined
}

function stopTracks(): void {
  stream?.getTracks().forEach(track => track.stop())
  stream = null
}

/** 关闭或重新开始时结束当前会话；递增代次可让权限请求、停止事件和保存响应全部失效。 */
function teardown(): void {
  session += 1
  finishWhenStopped = false
  clearTimers()
  const current = recorder
  recorder = null
  if (current) {
    current.ondataavailable = null
    current.onstop = null
    current.onerror = null
    if (current.state !== 'inactive') {
      try { current.stop() } catch { /* 录音已经结束或浏览器已回收时无需再次停止。 */ }
    }
  }
  stopTracks()
  chunks = []
  pendingRecording.value = null
  elapsedMs.value = 0
  accumulatedMs = 0
  errorKey.value = ''
  state.value = 'idle'
}

function currentElapsed(): number {
  return accumulatedMs + (state.value === 'recording' ? Date.now() - segmentStartedAt : 0)
}

function tick(): void {
  if (state.value !== 'recording') return
  elapsedMs.value = currentElapsed()
  if (elapsedMs.value >= MAX_RECORDING_MS) finish()
}

function scheduleLimit(): void {
  if (limitTimer !== undefined) window.clearTimeout(limitTimer)
  if (state.value !== 'recording') return
  const remaining = Math.max(0, MAX_RECORDING_MS - currentElapsed())
  limitTimer = window.setTimeout(() => { if (state.value === 'recording') finish() }, remaining)
}

function failureFor(cause: unknown): string {
  const name = cause && typeof cause === 'object' && 'name' in cause ? String(cause.name) : ''
  return ['NotAllowedError', 'SecurityError', 'NotFoundError', 'NotReadableError'].includes(name) ? 'permissionDenied' : 'failed'
}

/** 点击录音入口后立即请求权限并开始；不支持或拒绝时在当前对话框给出可重试的说明。 */
async function begin(): Promise<void> {
  teardown()
  const id = session
  state.value = 'requesting'
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    state.value = 'error'
    errorKey.value = 'unsupported'
    return
  }
  let acquired: MediaStream
  try {
    acquired = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (cause) {
    if (id !== session) return
    state.value = 'error'
    errorKey.value = failureFor(cause)
    return
  }
  if (id !== session || !props.modelValue) {
    acquired.getTracks().forEach(track => track.stop())
    return
  }
  stream = acquired
  try {
    const mimeType = chooseAudioRecordingMime(type => MediaRecorder.isTypeSupported(type))
    const instance = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    recorder = instance
    chunks = []
    accumulatedMs = 0
    elapsedMs.value = 0
    instance.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    instance.onerror = () => {
      if (id !== session) return
      clearTimers()
      stopTracks()
      recorder = null
      state.value = 'error'
      errorKey.value = 'failed'
    }
    instance.onstop = () => {
      if (id !== session || !recorder) return
      clearTimers()
      stopTracks()
      recorder = null
      if (!finishWhenStopped) return
      finishWhenStopped = false
      const mime = instance.mimeType || mimeType || 'audio/webm'
      const contentType = audioAttachmentContentType(mime)
      const blob = new Blob(chunks, { type: contentType })
      chunks = []
      if (!blob.size) {
        state.value = 'error'
        errorKey.value = 'empty'
        return
      }
      pendingRecording.value = {
        blob, contentType, durationMs: Math.max(0, elapsedMs.value), fileName: recordingFileName(contentType),
      }
      void savePending()
    }
    instance.start(250)
    state.value = 'recording'
    segmentStartedAt = Date.now()
    tickTimer = window.setInterval(tick, 200)
    scheduleLimit()
  } catch {
    stopTracks()
    if (id === session) {
      state.value = 'error'
      errorKey.value = 'failed'
    }
  }
}

function togglePause(): void {
  if (!recorder) return
  if (state.value === 'recording') {
    elapsedMs.value = currentElapsed()
    accumulatedMs = elapsedMs.value
    recorder.pause()
    state.value = 'paused'
    clearTimers()
    return
  }
  if (state.value === 'paused') {
    recorder.resume()
    state.value = 'recording'
    segmentStartedAt = Date.now()
    tickTimer = window.setInterval(tick, 200)
    scheduleLimit()
  }
}

/** 暂停时停止录音同样有效；真正关闭由 onstop 在编码完最后一块数据后执行。 */
function finish(): void {
  if (!recorder || !active.value) return
  elapsedMs.value = currentElapsed()
  clearTimers()
  finishWhenStopped = true
  state.value = 'saving'
  recorder.stop()
}

async function savePending(): Promise<void> {
  const pending = pendingRecording.value
  if (!pending || saveInFlight) return
  saveInFlight = true
  state.value = 'saving'
  errorKey.value = ''
  try {
    let saved = false
    try { saved = await props.upload(pending) } catch { saved = false }
    if (saved) {
      pendingRecording.value = null
      opened.value = false
      teardown()
      return
    }
    state.value = 'error'
    errorKey.value = 'uploadFailed'
  } finally {
    saveInFlight = false
  }
}

/** 关闭对话框或放弃未保存录音时只停本地流，不向项目写入任何节点。 */
function discard(): void {
  opened.value = false
  teardown()
}

function handleClosed(): void {
  if (state.value !== 'idle') teardown()
}

watch(() => props.modelValue, open => { if (open) void begin(); else teardown() })
onBeforeUnmount(teardown)
</script>

<template>
  <el-dialog
    v-model="opened"
    :title="t('projects.audioRecorder.title')"
    width="min(420px, calc(100vw - 32px))"
    append-to-body
    :close-on-click-modal="false"
    :close-on-press-escape="state !== 'saving'"
    :show-close="state !== 'saving'"
    @closed="handleClosed"
  >
    <div class="audio-recorder" :class="{ 'is-active': state === 'recording', 'is-paused': state === 'paused', 'is-error': state === 'error' }">
      <span class="audio-recorder-icon" aria-hidden="true"><el-icon><Microphone /></el-icon></span>
      <p class="audio-recorder-status" role="status" aria-live="polite">{{ statusLabel }}</p>
      <p class="audio-recorder-time" aria-label="duration">{{ timeLabel }}</p>
      <p v-if="errorKey" class="audio-recorder-error" role="alert">{{ t(`projects.audioRecorder.${errorKey}`) }}</p>
      <p v-else class="audio-recorder-hint">{{ t('projects.audioRecorder.hint', { minutes: MAX_RECORDING_MINUTES }) }}</p>
    </div>
    <template #footer>
      <div class="audio-recorder-actions">
        <template v-if="active">
          <el-button :disabled="state === 'saving'" @click="togglePause">{{ t(state === 'paused' ? 'projects.audioRecorder.resume' : 'projects.audioRecorder.pause') }}</el-button>
          <el-button type="primary" @click="finish">{{ t('projects.audioRecorder.finish') }}</el-button>
        </template>
        <template v-else-if="state === 'error'">
          <el-button v-if="pendingRecording" type="primary" @click="savePending">{{ t('projects.audioRecorder.retrySave') }}</el-button>
          <el-button v-else @click="begin">{{ t('projects.audioRecorder.retry') }}</el-button>
        </template>
        <el-button v-if="state !== 'saving' && state !== 'requesting'" @click="discard">{{ t('projects.audioRecorder.cancel') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.audio-recorder { display: grid; justify-items: center; gap: 8px; padding: 10px 0 6px; text-align: center; }
.audio-recorder-icon { display: grid; width: 76px; height: 76px; place-items: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent); transition: background-color .2s ease, color .2s ease, box-shadow .2s ease; }
.audio-recorder-icon .el-icon { font-size: 34px; }
.audio-recorder.is-active .audio-recorder-icon { background: color-mix(in srgb, var(--danger) 14%, var(--surface)); color: var(--danger); box-shadow: 0 0 0 0 color-mix(in srgb, var(--danger) 34%, transparent); animation: audio-recorder-pulse 1.7s ease-out infinite; }
.audio-recorder.is-paused .audio-recorder-icon { background: var(--surface-muted); color: var(--warning); }
.audio-recorder.is-error .audio-recorder-icon { background: color-mix(in srgb, var(--danger) 12%, var(--surface)); color: var(--danger); }
.audio-recorder-status { margin: 4px 0 0; color: var(--ink); font-size: 15px; font-weight: 600; }
.audio-recorder-time { margin: 0; color: var(--ink); font-size: 32px; font-variant-numeric: tabular-nums; font-weight: 600; letter-spacing: .02em; line-height: 1.15; }
.audio-recorder-hint, .audio-recorder-error { max-width: 310px; margin: 0; font-size: 12px; line-height: 1.55; }
.audio-recorder-hint { color: var(--muted); }
.audio-recorder-error { color: var(--danger); }
.audio-recorder-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.audio-recorder-actions :deep(.el-button) { margin: 0; }
@keyframes audio-recorder-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--danger) 34%, transparent); }
  70% { box-shadow: 0 0 0 12px transparent; }
  100% { box-shadow: 0 0 0 0 transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .audio-recorder.is-active .audio-recorder-icon { animation: none; }
}
</style>
