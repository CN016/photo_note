import { describe, expect, it } from 'vitest'
import {
  blockHasText,
  blockNoteRichHtml,
  editableBlockAnchors,
  plainTextToRichHtml,
  richHtmlToPlainText,
  sanitizeRichHtml,
} from './richText'

describe('策划图片块富文本与普通文本', () => {
  it('富文本只保留白名单标签，并移除脚本、样式与所有属性', () => {
    const dirty = '<div onclick="alert(1)"><b>加粗</b><span style="color:red">文字</span><script>alert(1)</script><img src=x onerror="alert(2)"><u>下划线</u></div>'
    expect(sanitizeRichHtml(dirty)).toBe('<div><b>加粗</b>文字<u>下划线</u></div>')
    expect(sanitizeRichHtml('<strong onmouseover="x">安全</strong><a href="javascript:alert(1)">链接</a>')).toBe('<strong>安全</strong>链接')
    expect(sanitizeRichHtml(undefined as unknown as string)).toBe('')
  })

  it('纯文本转义换行并可还原为普通文本', () => {
    const html = plainTextToRichHtml('第一行\n第二行 <标签> & "引号"')
    expect(html).toBe('第一行<br>第二行 &lt;标签&gt; &amp; &quot;引号&quot;')
    expect(richHtmlToPlainText(html)).toBe('第一行\n第二行 <标签> & "引号"')
    expect(richHtmlToPlainText('<b>富文本备注</b><div>第二行说明</div>')).toBe('富文本备注\n第二行说明')
    expect(richHtmlToPlainText('<div>第一段</div><div>第二段</div>')).toBe('第一段\n第二段')
    expect(richHtmlToPlainText('<ul><li>甲</li><li>乙</li></ul>')).toBe('甲\n乙')
  })

  it('块备注优先使用来源匹配的富文本；来源不匹配时回退最新普通备注', () => {
    const rich = { image_note: '第一行\n第二行', image_note_source: '第一行\n第二行', image_note_html: '<div><b>第一行</b></div><div>第二行</div>' }
    expect(blockNoteRichHtml(rich)).toBe('<div><b>第一行</b></div><div>第二行</div>')
    expect(blockNoteRichHtml({ ...rich, image_note: '灵感详情里修改后的备注' })).toBe('灵感详情里修改后的备注')
    expect(blockNoteRichHtml({ image_note: '旧备注' })).toBe('旧备注')
    expect(blockNoteRichHtml(undefined)).toBe('')
  })

  it('可编辑锚点保留空文本位置，便于块内原地编辑', () => {
    const anchors = editableBlockAnchors({ anchors: [{ id: 'a', note: '天气' }, { id: 'b', note: '' }, { note: 8 }, null] })
    expect(anchors).toEqual([{ rawIndex: 0, id: 'a', note: '天气' }, { rawIndex: 1, id: 'b', note: '' }])
    expect(blockHasText({ image_note: '', anchors: [{ note: ' ' }] })).toBe(false)
    expect(blockHasText({ image_note_html: '<b>备注</b>', image_note_source: '', image_note: '' })).toBe(true)
  })
})
