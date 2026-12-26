import { imageNote } from '../images/imageNote'
import { hasAnchorNoteContent, splitAnchorNote } from '../views/editorAnchorLayout'
import { parseEditorDocument } from '../../../../packages/editor-core/src'

/** 脚本卡片左侧展示的文字；来源只读现有图片备注和锚点，不写回新字段。 */
export interface ScriptCardText {
  note: string
  anchors: Array<{ id: string; title: string; description: string }>
}

/**
 * 把现有灵感图文档转换为卡片展示所需文字。
 * 空锚点不展示；锚点标题和描述沿用详情页的第一行/后续行拆分规则。
 */
export function scriptCardText(data: Record<string, unknown> | undefined): ScriptCardText {
  const parsed = parseEditorDocument(data ?? {})
  return {
    note: imageNote(data),
    anchors: parsed.anchors.flatMap(anchor => {
      if (!hasAnchorNoteContent(anchor.note)) return []
      const { title, description } = splitAnchorNote(anchor.note)
      return [{ id: anchor.id, title, description }]
    }),
  }
}
