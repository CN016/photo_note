/**
 * 把灵感图的整图备注拆成紧凑展示行。
 *
 * 备注原本是自由文本，用户常用空行分隔“引导/拍摄方法”等段落；直接按原样渲染会让每个空行占一整行，
 * 在移动端形成大片空白。此处只移除空行与行尾空白，保留每行前导空格、文字顺序和全部非空内容。
 * 编辑态仍使用原始 textarea 值，不修改已保存的用户文本。
 */
export function detailNoteLines(text: string): string[] {
  if (!text) return []
  return text
    .split(/\r?\n/)
    .map(line => line.replace(/\s+$/u, ''))
    .filter(line => line.trim().length > 0)
}
