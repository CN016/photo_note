/**
 * 策划脚本图片块的无边框富文本与普通文本编辑辅助。
 * 只保留少量内联格式标签，不保存属性、链接、图片或脚本，避免把外部 HTML 带入策划与灵感图数据。
 */

const ALLOWED_TAGS = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'div', 'p', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const BLOCKED_CONTENT = /<\s*(script|style|iframe|object|embed|template|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi

/** 转义普通文本，确保写入编辑器时不会生成额外标签。 */
export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 将纯文本按换行转成安全 HTML；用于旧备注、无 HTML 字段与空值占位。 */
export function plainTextToRichHtml(value: string): string {
  return escapeHtmlText(value.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>')
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

/**
 * 清洗富文本：移除脚本/样式等危险容器与所有属性，只保留允许的标签名称。
 * 允许标签按原嵌套输出；未知标签只去掉标签本身，保留其中文本。
 */
export function sanitizeRichHtml(value: string): string {
  if (typeof value !== 'string') return ''
  const withoutDangerous = value.replace(BLOCKED_CONTENT, '').replace(/<!--[\s\S]*?-->/g, '')
  return withoutDangerous
    .replace(/<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)(?:\s[^<>]*?)?\s*\/?\s*>/g, (_match, closing: string, name: string) => {
      const tag = name.toLowerCase()
      if (!ALLOWED_TAGS.has(tag)) return ''
      if (tag === 'br') return '<br>'
      return closing ? `</${tag}>` : `<${tag}>`
    })
    .trim()
}

/** 从富文本提取普通文本，块级结束与换行保留为换行，供 data.image_note 与复制共享。 */
export function richHtmlToPlainText(value: string): string {
  if (typeof value !== 'string') return ''
  const withoutDangerous = value.replace(BLOCKED_CONTENT, '').replace(/<!--[\s\S]*?-->/g, '')
  // 按标签边界逐段提取：块级标签与 <br> 只在需要处补一个换行，既保留 contenteditable 的 div 分行，
  // 又不会把相邻 div 变成多余空行或把两行文字直接粘在一起。
  let output = ''
  let lastIndex = 0
  const appendText = (text: string) => { output += decodeBasicEntities(text) }
  for (const match of withoutDangerous.matchAll(/<[^>]*>/g)) {
    const index = match.index ?? 0
    appendText(withoutDangerous.slice(lastIndex, index))
    lastIndex = index + match[0].length
    const tag = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)/.exec(match[0])
    if (!tag) continue
    const name = tag[2].toLowerCase()
    if (name === 'br') {
      output += '\n'
      continue
    }
    if (name === 'div' || name === 'p' || name === 'li' || /^h[1-6]$/.test(name)) {
      if (output && !output.endsWith('\n')) output += '\n'
    }
  }
  appendText(withoutDangerous.slice(lastIndex))
  return output
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
}

/**
 * 图片块备注优先使用带来源校验的富文本：
 * image_note_source 必须与当前 image_note 完全一致，否则说明备注已在灵感详情被改过，
 * 此时回退到最新普通文本，确保返回策划后看到最新内容。
 */
export function blockNoteRichHtml(data: Record<string, unknown> | undefined): string {
  if (!data) return ''
  const plain = typeof data.image_note === 'string' ? data.image_note : ''
  if (typeof data.image_note_html === 'string' && typeof data.image_note_source === 'string' && data.image_note_source === plain) {
    return sanitizeRichHtml(data.image_note_html)
  }
  return plainTextToRichHtml(plain)
}

/** 判断图片块是否还有可展示的文字（备注或有内容的锚点）。 */
export function blockHasText(data: Record<string, unknown> | undefined): boolean {
  if (!data) return false
  const plain = richHtmlToPlainText(blockNoteRichHtml(data))
  if (plain.trim()) return true
  return Array.isArray(data.anchors) && data.anchors.some(anchor => {
    if (!anchor || typeof anchor !== 'object') return false
    return typeof (anchor as Record<string, unknown>).note === 'string' && String((anchor as Record<string, unknown>).note).trim().length > 0
  })
}

/** 拆出可编辑锚点；保留空文本锚点用于块内原地编辑，预览时再决定是否隐藏空锚点。 */
export interface EditableBlockAnchor {
  rawIndex: number
  id: string
  note: string
}

export function editableBlockAnchors(data: Record<string, unknown> | undefined): EditableBlockAnchor[] {
  if (!data || !Array.isArray(data.anchors)) return []
  return data.anchors.flatMap((value, rawIndex) => {
    if (!value || typeof value !== 'object') return []
    const item = value as Record<string, unknown>
    if (typeof item.note !== 'string') return []
    const id = typeof item.id === 'string' && item.id ? item.id : `anchor-${rawIndex}`
    return [{ rawIndex, id, note: item.note }]
  })
}

/** 新增灵感图进入策划时写入的固定脚本模板：两个标题各带一个可编辑的无序列表项。 */
export const PROJECT_SCRIPT_TEMPLATE_HTML = '<h3>动作与引导</h3><ul><li>点击填写动作与引导</li></ul><h3>拍摄方法</h3><ul><li>点击填写拍摄方法</li></ul>'
export const PROJECT_SCRIPT_TEMPLATE_PLAIN = '动作与引导\n点击填写动作与引导\n拍摄方法\n点击填写拍摄方法'

/**
 * 为新增到策划的灵感图准备模板数据。
 * 若图片已有备注文字则返回 null，避免覆盖灵感库原有描述；有锚点但无备注时保留锚点并补上模板。
 */
export function ensureProjectScriptTemplate(data: Record<string, unknown> | undefined): Record<string, unknown> | null {
  const base = data ?? {}
  if (richHtmlToPlainText(blockNoteRichHtml(base)).trim()) return null
  return {
    ...base,
    image_note: PROJECT_SCRIPT_TEMPLATE_PLAIN,
    image_note_html: PROJECT_SCRIPT_TEMPLATE_HTML,
    image_note_source: PROJECT_SCRIPT_TEMPLATE_PLAIN,
  }
}
