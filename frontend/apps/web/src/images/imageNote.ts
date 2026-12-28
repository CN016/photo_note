import { normalizeProjectScriptTemplateData } from '../projects/richText'

/** 整图备注保存在兼容扩展字段data.image_note；旧文档没有此字段时不展示额外行。 */
export function imageNote(data: Record<string, unknown> | undefined): string {
  // 旧版策划脚本模板在脚本浏览/卡片读取时同样按新版展示，与详情页、策划脚本页保持一致。
  const normalized = normalizeProjectScriptTemplateData(data) ?? data
  return typeof normalized?.image_note === 'string' ? normalized.image_note.trim() : ''
}
