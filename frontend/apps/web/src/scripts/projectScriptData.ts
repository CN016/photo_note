import { api } from '../api/client'
import type { InspirationRecord } from '../api/types'
import { extractProjectImages } from './projectImages'

/** 项目脚本预览中的单个图片位置；record 为灵感图详情，storekey 为项目图片附件。 */
export interface ProjectScriptImage {
  record?: InspirationRecord
  fileName: string
  storekey?: string
  nodePath: number[]
  shotCompleted: boolean
}

/**
 * 按项目正文顺序准备脚本图片。灵感图详情并行读取，单张失败仍保留占位，避免影响后续照片完成状态。
 * 同一灵感图或多个附件位置共享网络缓存，但各自的 nodePath 和完成标记保持独立。
 */
export async function loadProjectScriptImages(document: unknown, fallbackName: string): Promise<ProjectScriptImage[]> {
  const references = extractProjectImages(document)
  const inspirationIDs = [...new Set(references.flatMap(reference => reference.kind === 'inspiration' ? [reference.inspirationId] : []))]
  const records = new Map<string, InspirationRecord>()
  await Promise.all(inspirationIDs.map(async id => {
    try {
      records.set(id, await api.inspiration(id))
    } catch { /* 单张灵感图读取失败不阻断其余脚本位置 */ }
  }))
  return references.map(reference => {
    if (reference.kind === 'attachment') {
      return { fileName: reference.fileName || fallbackName, storekey: reference.storekey, nodePath: reference.nodePath, shotCompleted: reference.shotCompleted }
    }
    const record = records.get(reference.inspirationId)
    return { record, fileName: record?.file_name || fallbackName, nodePath: reference.nodePath, shotCompleted: reference.shotCompleted }
  })
}
