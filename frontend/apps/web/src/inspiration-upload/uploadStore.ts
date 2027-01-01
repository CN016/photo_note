import { reactive } from 'vue'
import { api } from '../api/client'
import { ApiError } from '../api/types'
import { i18n } from '../i18n'
import { createEditorDocument } from '../../../../packages/editor-core/src'
import {
  analyzeImageColors, decodeImagePreview, makeWorkingJpeg, previewJpeg, readInspirationImageMetadata, releaseCanvas,
} from '../../../../packages/image-processing/src'
import { isAndroid } from '../../../../packages/platform-adapters'
import {
  createUploadItem, isUploadItemRetryable, INSPIRATION_UPLOAD_CONCURRENCY, type InspirationUploadItem,
} from './uploadQueue'
import {
  markInspirationUploadHistoryFileStored, removeInspirationUploadHistoryRecord,
  resetInspirationUploadHistory, resolveFailedInspirationUploadHistory, upsertInspirationUploadHistory,
} from './uploadHistory'
import { deleteFailedUploadFiles, loadFailedUploadFile, persistFailedUploadFile } from './failedUploadStore'

/** 灵感图上传队列的共享状态；放在模块级，页面卸载后任务和进度仍然保留。 */
export interface InspirationUploadState {
  items: InspirationUploadItem[]
  /** 每次全部任务从处理中变为结束时递增，灵感库据此刷新列表和日历数量。 */
  settledRevision: number
}

export const inspirationUploadState = reactive<InspirationUploadState>({ items: [], settledRevision: 0 })

/** 上传结果在无人查看时保留的时间，供用户看到完成或失败状态并进入详情。 */
const RESULT_VISIBLE_MS = 8_000
/** 为本地化错误和阶段文案调用全局语言包；队列不依赖组件上下文。 */
const translate = (key: string, params?: Record<string, unknown>): string => i18n.global.t(key, params ?? {})

let nextItemID = 0
/** 账号或空间切换时递增；旧批次即使迟到返回，也不能写入新范围的队列状态。 */
let generation = 0
let activeUploads = 0
let resultTimer: ReturnType<typeof setTimeout> | undefined
/** 记录是否曾经进入处理中，避免空闲时重复递增刷新版本。 */
let wasBusy = false
/** 批量新增图片页展示结果期间固定条目，防止完成后被首页的自动清理移除。 */
let pinCount = 0
let prepareChain: Promise<void> = Promise.resolve()
const pendingUploads: InspirationUploadItem[] = []

/** 每个文件准备和上传都会占用处理中名额；任一阶段为真就仍需展示进度。 */
export function isInspirationUploadInProgress(item: InspirationUploadItem): boolean {
  return item.stage === 'preparing' || item.stage === 'ready' || item.stage === 'uploading'
}

/** 将错误映射为语言包键，当前条目与近一个月历史共用同一份错误语义。 */
function localErrorKey(cause: unknown): string {
  if (cause instanceof ApiError) {
    const aliases: Record<string, string> = {
      file_too_large: 'common.errors.file_too_large', http_413: 'common.errors.file_too_large', payload_too_large: 'common.errors.file_too_large',
      invalid_file: 'common.errors.invalid_file', http_415: 'common.errors.invalid_file',
      invalid_image: 'common.errors.invalid_image', internal_error: 'common.errors.internal_error', invalid_response: 'common.errors.internal_error',
    }
    if (aliases[cause.code]) return aliases[cause.code]
    if (cause.code === 'network') return 'common.errors.network'
    const key = `common.errors.${cause.code}`
    if (translate(key) !== key) return key
    if (cause.status >= 500) return 'common.errors.internal_error'
  }
  return 'inspirationUpload.uploadFailed'
}

/** 终态时写入历史；同一图片重试更新原记录，历史记录不保存文件或预览。 */
function recordHistoryOutcome(item: InspirationUploadItem, status: 'done' | 'failed', errorKey = ''): void {
  const id = item.historyId || `inspiration-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  item.historyId = id
  if (status === 'done') {
    // 同名文件已重新保存成功时，旧的失败记录及持久化原图不再有用。
    const removed = resolveFailedInspirationUploadHistory(item.file.name)
    void deleteFailedUploadFiles([...removed, id])
  }
  upsertInspirationUploadHistory({
    id, fileName: item.file.name, fileSize: item.file.size, status, finishedAt: Date.now(), errorKey,
  })
  if (status === 'failed') {
    // 原图异步保存到 IndexedDB；保存成功后历史行可从“重新选择照片”变为直接“重新上传”。
    void persistFailedUploadFile(id, item.file).then(stored => {
      if (stored) markInspirationUploadHistoryFileStored(id, true)
    }).catch(() => {})
  }
}

/** 释放缩略图对象地址，并清空条目中的引用以便浏览器回收大图。 */
function releasePreview(item: InspirationUploadItem): void {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  item.previewUrl = ''
  item.previewBlob = null
}

function cancelResultCleanup(): void {
  if (resultTimer !== undefined) clearTimeout(resultTimer)
  resultTimer = undefined
}

/** 完成后自动移除成功条目，失败条目保留以便重试；上传页固定期间不自动清理。 */
function scheduleResultCleanup(): void {
  cancelResultCleanup()
  if (pinCount > 0 || inspirationUploadState.items.some(isInspirationUploadInProgress)) return
  resultTimer = setTimeout(() => {
    resultTimer = undefined
    if (pinCount > 0) return
    for (let index = inspirationUploadState.items.length - 1; index >= 0; index -= 1) {
      const item = inspirationUploadState.items[index]
      if (item.stage !== 'done') continue
      inspirationUploadState.items.splice(index, 1)
      releasePreview(item)
    }
  }, RESULT_VISIBLE_MS)
}

/** 上传页打开时固定结果；离开后恢复自动清理，让失败项继续留在首页进度入口。 */
export function pinInspirationUploadResults(): void {
  pinCount += 1
  cancelResultCleanup()
}

export function unpinInspirationUploadResults(): void {
  pinCount = Math.max(0, pinCount - 1)
  if (pinCount === 0) scheduleResultCleanup()
}

/** 只从当前队列移除尚未成功提交的单个条目；成功提交的记录不允许通过上传页误删。 */
export function removeInspirationUploadItem(id: number): void {
  const index = inspirationUploadState.items.findIndex(item => item.id === id)
  if (index < 0) return
  const item = inspirationUploadState.items[index]
  if (item.stage === 'done' || isInspirationUploadInProgress(item)) return
  const queued = pendingUploads.indexOf(item)
  if (queued >= 0) pendingUploads.splice(queued, 1)
  inspirationUploadState.items.splice(index, 1)
  releasePreview(item)
  if (!inspirationUploadState.items.length) cancelResultCleanup()
}

/** 清除已完成和失败条目，正在处理的条目继续保留；用户可从首页重新发起添加。 */
export function dismissFinishedInspirationUploads(): void {
  for (let index = inspirationUploadState.items.length - 1; index >= 0; index -= 1) {
    const item = inspirationUploadState.items[index]
    if (isInspirationUploadInProgress(item)) continue
    inspirationUploadState.items.splice(index, 1)
    releasePreview(item)
  }
  if (!inspirationUploadState.items.length) cancelResultCleanup()
}

/** 为一张图片读取原始元数据与预览；失败只影响当前条目，其余图片继续准备和上传。 */
async function prepareItem(item: InspirationUploadItem, token: number): Promise<boolean> {
  try {
    const metadata = await readInspirationImageMetadata(item.file)
    const previewBlob = await previewJpeg(item.file, 720)
    const previewUrl = URL.createObjectURL(previewBlob)
    if (token !== generation) {
      URL.revokeObjectURL(previewUrl)
      return false
    }
    item.imageMetadata = metadata
    item.previewUrl = previewUrl
    item.previewBlob = previewBlob
    item.stage = 'ready'
    return true
  } catch {
    if (token !== generation) return false
    item.stage = 'failed'
    item.previewFailed = true
    item.error = translate('inspirationUpload.previewFailed')
    recordHistoryOutcome(item, 'failed', 'inspirationUpload.previewFailed')
    return false
  }
}

/** 逐张准备预览，避免同时解码多张大图；每张准备好后立即加入上传队列。 */
function queuePreparation(batch: InspirationUploadItem[], token: number): void {
  const run = async () => {
    for (const item of batch) {
      if (token !== generation || !inspirationUploadState.items.includes(item)) return
      const prepared = await prepareItem(item, token)
      if (token !== generation) return
      if (!prepared) continue
      pendingUploads.push(item)
      pumpUploads(token)
    }
    settleIfIdle(token)
  }
  prepareChain = prepareChain.then(run, run)
}

/** 按原始 File 上传原图、工作副本并创建灵感图记录；阶段 key 保存后重试不会重复上传。 */
async function uploadItem(item: InspirationUploadItem, token: number): Promise<void> {
  if (token !== generation) return
  item.stage = 'uploading'
  item.error = ''
  let phase: 'source' | 'working' | 'record' = 'source'
  try {
    if (!item.sourceImageKey) {
      item.progressLabel = translate('inspirationUpload.uploadingOriginal')
      const original = await api.upload(item.file, item.file.name)
      if (token !== generation) return
      item.sourceImageKey = original.storekey
    }

    if (!item.workingImageKey) {
      phase = 'working'
      item.progressLabel = translate('inspirationUpload.preparingWorkingCopy')
      let working: Blob
      try {
        const decoded = await decodeImagePreview(item.file)
        try {
          // 与单个上传流程一致地生成颜色画像；批量新增后无需逐张打开详情触发分析。
          try { item.colorAnalysis = analyzeImageColors(decoded.canvas) }
          catch { item.colorAnalysis = null }
          working = await makeWorkingJpeg(decoded.canvas)
        } finally {
          releaseCanvas(decoded.canvas)
        }
      } catch {
        // 超高分/特殊编码原图在完整解码时可能失败；保留原始 File 不变，退回已成功生成的 720px JPEG 工作副本。
        if (!item.previewBlob) throw new Error('working_copy_unavailable')
        item.colorAnalysis = null
        working = item.previewBlob
      }
      if (token !== generation) return
      const baseName = item.file.name.replace(/\.[^.]+$/, '') || 'inspiration'
      item.progressLabel = translate('inspirationUpload.uploadingPreview')
      const copy = await api.upload(working, `${baseName}.jpg`)
      if (token !== generation) return
      item.workingImageKey = copy.storekey
    }

    if (token !== generation) return
    phase = 'record'
    item.progressLabel = translate('inspirationUpload.creatingRecord')
    const data: Record<string, unknown> = { ...createEditorDocument(), source_image_key: item.sourceImageKey }
    if (item.colorAnalysis) data.color_analysis = item.colorAnalysis
    const metadata = item.imageMetadata ?? { source_file_size: item.file.size, extra: {} }
    try {
      await api.createInspiration(item.workingImageKey, item.file.name, data, metadata)
    } catch (cause) {
      // 某些图片的扩展标签会让整份元数据无法被服务端解码；只重试创建记录，文件 key 与编辑数据保持不变。
      // 排除空间切换等状态错误，避免在会话失效时用降级元数据再次提交。
      const metadataRejected = cause instanceof ApiError
        && ['invalid_request', 'validation_failed', 'request_too_large'].includes(cause.code)
      if (!metadataRejected) throw cause
      await api.createInspiration(item.workingImageKey, item.file.name, data, { source_file_size: item.file.size, extra: {} })
    }
    if (token !== generation) return
    item.stage = 'done'
    item.progressLabel = translate('inspirationUpload.uploaded')
    recordHistoryOutcome(item, 'done')
  } catch (cause) {
    if (token !== generation) return
    const errorKey = !(cause instanceof ApiError) && phase === 'working' ? 'inspirationUpload.processingFailed' : localErrorKey(cause)
    item.stage = 'failed'
    item.progressLabel = ''
    item.error = translate(errorKey)
    recordHistoryOutcome(item, 'failed', errorKey)
  }
}

/** 结束后统一通知一次刷新；仍在准备、排队或上传时保持未结算状态。 */
function settleIfIdle(token: number): void {
  if (token !== generation) return
  const busy = activeUploads > 0 || pendingUploads.length > 0
    || inspirationUploadState.items.some(item => item.stage === 'preparing' || item.stage === 'ready')
  if (busy) {
    wasBusy = true
    return
  }
  if (!wasBusy) return
  wasBusy = false
  inspirationUploadState.settledRevision += 1
  scheduleResultCleanup()
}

/** 最多按平台并发上限启动上传；Android 旧壳代理线程有限，保持 2 路。 */
function pumpUploads(token: number): void {
  if (token !== generation) return
  const limit = isAndroid() ? 2 : INSPIRATION_UPLOAD_CONCURRENCY
  while (activeUploads < limit && pendingUploads.length > 0) {
    const item = pendingUploads.shift()!
    if (!inspirationUploadState.items.includes(item) || !isUploadItemRetryable(item)) continue
    activeUploads += 1
    void uploadItem(item, token).finally(() => {
      if (token !== generation) return
      activeUploads -= 1
      pumpUploads(token)
      settleIfIdle(token)
    })
  }
  settleIfIdle(token)
}

/**
 * 灵感库加号选中文件后立即调用：创建条目、逐张准备预览并自动上传。
 * 不跳转页面；即使调用方随后的页面切换，任务仍由模块级队列继续执行。
 */
export function enqueueInspirationFiles(files: File[]): void {
  const usable = files.filter(Boolean)
  if (!usable.length) return
  cancelResultCleanup()
  wasBusy = true
  const token = generation
  const batch = usable.map(file => {
    const item = createUploadItem(nextItemID++, file)
    inspirationUploadState.items.push(item)
    return item
  })
  queuePreparation(batch, token)
}

/** 重试单个失败条目；预览失败的图片会重新读取，已上传的阶段 key 直接复用。 */
export function retryInspirationUploadItem(id: number): void {
  const item = inspirationUploadState.items.find(candidate => candidate.id === id)
  if (!item || item.stage !== 'failed') return
  const token = generation
  if (item.previewFailed) {
    cancelResultCleanup()
    wasBusy = true
    item.previewFailed = false
    item.error = ''
    item.progressLabel = ''
    item.stage = 'preparing'
    queuePreparation([item], token)
    return
  }
  if (!isUploadItemRetryable(item)) return
  cancelResultCleanup()
  wasBusy = true
  item.error = ''
  item.progressLabel = translate('inspirationUpload.ready')
  item.stage = 'ready'
  pendingUploads.push(item)
  pumpUploads(token)
}

/**
 * 历史失败记录直接重新上传：优先复用当前会话仍存在的条目，否则从 IndexedDB 取回失败原图。
 * 取回文件后删除旧失败记录与原图，再进入共享队列；不会打开图片选择器。
 */
export async function retryStoredFailedUpload(recordId: string): Promise<'queued' | 'missing'> {
  const current = inspirationUploadState.items.find(item => item.historyId === recordId)
  if (current) {
    retryInspirationUploadItem(current.id)
    return current.stage === 'ready' || isInspirationUploadInProgress(current) ? 'queued' : 'missing'
  }
  const file = await loadFailedUploadFile(recordId)
  if (!file) {
    markInspirationUploadHistoryFileStored(recordId, false)
    return 'missing'
  }
  removeInspirationUploadHistoryRecord(recordId)
  await deleteFailedUploadFiles([recordId])
  enqueueInspirationFiles([file])
  return 'queued'
}

/** 失败项一次重试，每张仍独立上传，单个继续失败不会阻塞其它图片。 */
export function retryFailedInspirationUploads(): void {
  const failed = inspirationUploadState.items.filter(item => item.stage === 'failed')
  for (const item of failed) retryInspirationUploadItem(item.id)
}

/**
 * 账号、空间或会话变化时清空队列；递增代次让旧批次的迟到响应失效。
 * 旧任务可能已经写入原范围，但绝不会把状态、成功数量或失败提示写进新范围。
 */
export function resetInspirationUploads(): void {
  generation += 1
  activeUploads = 0
  wasBusy = false
  pendingUploads.length = 0
  prepareChain = Promise.resolve()
  cancelResultCleanup()
  for (const item of inspirationUploadState.items) releasePreview(item)
  inspirationUploadState.items.splice(0, inspirationUploadState.items.length)
  resetInspirationUploadHistory()
}
