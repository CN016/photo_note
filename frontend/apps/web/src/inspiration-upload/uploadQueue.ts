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
  previewFailed: boolean
  imageMetadata: InspirationImageMetadata | null
  colorAnalysis: ColorAnalysis | null
  sourceImageKey: string
  workingImageKey: string
  progressLabel: string
  error: string
}

/** 创建响应式上传条目；必须通过返回值修改状态，直接改原始对象不会触发按钮和进度更新。 */
export function createUploadItem(id: number, file: File): InspirationUploadItem {
  return reactive<InspirationUploadItem>({
    id, file, stage: 'preparing', previewUrl: '', previewFailed: false,
    imageMetadata: null, colorAnalysis: null, sourceImageKey: '', workingImageKey: '', progressLabel: '', error: '',
  })
}

/** 只有预览成功且尚未成功提交的条目才允许上传或重试，避免把失败预览反复提交。 */
export function isUploadItemRetryable(item: InspirationUploadItem): boolean {
  return !item.previewFailed && Boolean(item.previewUrl) && (item.stage === 'ready' || item.stage === 'failed')
}
