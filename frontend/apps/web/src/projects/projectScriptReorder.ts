interface ScriptDocumentNode {
  type?: unknown
  attrs?: unknown
  content?: unknown
}

/** 与脚本图片提取规则一致：只接受受控灵感图引用和图片类型项目附件节点。 */
function isScriptImageNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const value = node as ScriptDocumentNode
  const attrs = value.attrs && typeof value.attrs === 'object' ? value.attrs as Record<string, unknown> : {}
  if (value.type === 'inspirationImage') {
    return typeof attrs.src === 'string' && attrs.src.startsWith('inspiration://') && attrs.src.length > 'inspiration://'.length
  }
  return value.type === 'projectAttachment'
    && typeof attrs.contentType === 'string' && attrs.contentType.startsWith('image/')
    && typeof attrs.storekey === 'string' && attrs.storekey.length > 0
}

interface ResolvedScriptNode {
  parent: ScriptDocumentNode
  index: number
  node: unknown
}

/** 按 ProseMirror 节点路径定位父容器和当前节点；越界或非法路径返回 null。 */
function resolveNode(root: ScriptDocumentNode, path: readonly number[]): ResolvedScriptNode | null {
  if (!path.length) return null
  let parent = root
  for (let depth = 0; depth < path.length; depth += 1) {
    const index = path[depth]
    if (!Number.isInteger(index) || index! < 0 || !Array.isArray(parent.content)) return null
    const child = parent.content[index!]
    if (!child || typeof child !== 'object') return null
    if (depth === path.length - 1) return { parent, index: index!, node: child }
    parent = child as ScriptDocumentNode
  }
  return null
}

/**
 * 交换两个脚本图片节点在正文中的位置，返回隔离的新文档；不修改原文档。
 * 图片块在文档中可能位于不同容器，因此只交换节点本体，保留周围标题、段落和其他附件结构。
 */
export function swapProjectImageNodes(document: unknown, fromPath: readonly number[], toPath: readonly number[]): Record<string, unknown> | null {
  if (!document || typeof document !== 'object' || fromPath.length === 0 || toPath.length === 0) return null
  if (fromPath.length === toPath.length && fromPath.every((value, index) => value === toPath[index])) return null
  const clone = JSON.parse(JSON.stringify(document)) as ScriptDocumentNode
  const from = resolveNode(clone, fromPath)
  const to = resolveNode(clone, toPath)
  if (!from || !to || !isScriptImageNode(from.node) || !isScriptImageNode(to.node)) return null
  const fromContent = from.parent.content as unknown[]
  const toContent = to.parent.content as unknown[]
  fromContent[from.index] = to.node
  toContent[to.index] = from.node
  return clone as Record<string, unknown>
}
