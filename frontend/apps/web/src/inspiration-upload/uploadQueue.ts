import { reactive } from 'vue'
import type { InspirationImageMetadata } from '../api/types'
import type { ColorAnalysis } from '../../../../packages/image-processing/src'

/** 单张图片在批次中的处理阶段，用于区分预览准备、上传和失败重试。 */
export type UploadStage = 'preparing' | 'ready' | 'uploading' | 'done' | 'failed'

/** 单张图片在批次中的前端状态；上传分阶段保存 key，以便失败后只重试未完成步骤。 */
export interface InspirationUploadItem {
  id: number
  file: File
  stage: UploadStage
  previewUrl: string
  /** 720px 预览 JPEG；完整工作副本解码失败时直接上传此图作为兜底。 */
  previewBlob: Blob | null
  previewFailed: boolean
  imageMetadata: InspirationImageMetadata | null
  colorAnalysis: ColorAnalysis | null
  sourceImageKey: string
  workingImageKey: string
  /** 对应的近一个月上传历史标识；重试结果会更新同一条历史记录。 */
  historyId: string
  progressLabel: string
  error: string
}

/** 同一批次最多同时处理 5 张图片；兼顾上传速度与移动端解码/内存压力。 */
export const INSPIRATION_UPLOAD_CONCURRENCY = 5

/** 创建响应式上传条目；必须通过返回值修改状态，直接改原始对象不会触发按钮和进度更新。 */
export function createUploadItem(id: number, file: File): InspirationUploadItem {
  return reactive<InspirationUploadItem>({
    id, file, stage: 'preparing', previewUrl: '', previewBlob: null, previewFailed: false,
    imageMetadata: null, colorAnalysis: null, sourceImageKey: '', workingImageKey: '', historyId: '', progressLabel: '', error: '',
  })
}

/** 只有预览成功且尚未成功提交的条目才允许上传或重试，避免把失败预览反复提交。 */
export function isUploadItemRetryable(item: InspirationUploadItem): boolean {
  return !item.previewFailed && Boolean(item.previewUrl) && (item.stage === 'ready' || item.stage === 'failed')
}

/**
 * 用固定数量的 worker 并发处理任务，避免一次创建过多请求或解码任务。
 * 某项失败不会中断其它项，全部 worker 结束后再抛出第一个错误，保证调用方能准确结束 loading。
 */
export async function runWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return
  const workerCount = Math.min(Math.max(1, Math.floor(limit)), items.length)
  let cursor = 0
  let firstError: unknown
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++
      try { await task(items[index]) }
      catch (error) { if (firstError === undefined) firstError = error }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  if (firstError !== undefined) throw firstError
}
