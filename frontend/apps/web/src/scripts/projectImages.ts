/**
 * 项目正文中的可浏览图片引用。
 *
 * 只提取受控的灵感图引用和图片附件，视频、Office、PDF 等其它附件不参与脚本卡片。
 * 同一个图片可以被正文重复引用，重复引用保留为多个脚本位置。
 */
export type ProjectImageReference =
  | { kind: 'inspiration'; inspirationId: string }
  | { kind: 'attachment'; storekey: string; fileName: string }

interface DocumentNode {
  type?: unknown
  attrs?: unknown
  content?: unknown
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 深度遍历 ProseMirror 文档，按正文出现顺序收集图片节点。 */
export function extractProjectImages(document: unknown): ProjectImageReference[] {
  const images: ProjectImageReference[] = []
  const visited = new Set<object>()

  function visit(value: unknown): void {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    if (visited.has(value)) return
    visited.add(value)

    const node = value as DocumentNode
    const attrs = node.attrs && typeof node.attrs === 'object' ? node.attrs as Record<string, unknown> : {}
    if (node.type === 'inspirationImage') {
      const source = stringValue(attrs.src)
      const inspirationId = source.startsWith('inspiration://') ? source.slice('inspiration://'.length) : ''
      if (inspirationId) images.push({ kind: 'inspiration', inspirationId })
    } else if (node.type === 'projectAttachment') {
      const contentType = stringValue(attrs.contentType)
      const storekey = stringValue(attrs.storekey)
      if (contentType.startsWith('image/') && storekey) {
        images.push({ kind: 'attachment', storekey, fileName: stringValue(attrs.fileName) })
      }
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) visit(child)
    }
  }

  visit(document)
  return images
}
