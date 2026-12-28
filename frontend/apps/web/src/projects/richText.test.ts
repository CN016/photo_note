import { describe, expect, it } from 'vitest'
import {
  LEGACY_PROJECT_SCRIPT_TEMPLATE_HTML,
  LEGACY_PROJECT_SCRIPT_TEMPLATE_PLAIN,
  PROJECT_SCRIPT_TEMPLATE_HTML,
  PROJECT_SCRIPT_TEMPLATE_PLAIN,
  blockHasText,
  blockNoteRichHtml,
  editableBlockAnchors,
  ensureProjectScriptTemplate,
  normalizeProjectScriptTemplateData,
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

  it('新模板为“引导：”与“拍摄方法：”两个标题加空白段落，并可提取为兼容旧备注的普通文本', () => {
    expect(sanitizeRichHtml('<h3 onclick="x">引导：</h3><p><br></p><h3>拍摄方法：</h3><p><br></p>')).toBe(PROJECT_SCRIPT_TEMPLATE_HTML)
    expect(richHtmlToPlainText(PROJECT_SCRIPT_TEMPLATE_HTML)).toBe(PROJECT_SCRIPT_TEMPLATE_PLAIN)
    expect(PROJECT_SCRIPT_TEMPLATE_PLAIN).toBe('引导：\n\n拍摄方法：')
    expect(sanitizeRichHtml(LEGACY_PROJECT_SCRIPT_TEMPLATE_HTML)).toBe(LEGACY_PROJECT_SCRIPT_TEMPLATE_HTML)
    expect(richHtmlToPlainText(LEGACY_PROJECT_SCRIPT_TEMPLATE_HTML)).toBe(LEGACY_PROJECT_SCRIPT_TEMPLATE_PLAIN)
    expect(richHtmlToPlainText('<h2>标题</h2><p>段落</p><ol><li>一</li><li>二</li></ol>')).toBe('标题\n段落\n一\n二')
  })

  it('旧版自动模板读取时迁移为新版，用户已修改的备注和锚点保持原样', () => {
    const old = { image_note: LEGACY_PROJECT_SCRIPT_TEMPLATE_PLAIN, image_note_html: LEGACY_PROJECT_SCRIPT_TEMPLATE_HTML, image_note_source: LEGACY_PROJECT_SCRIPT_TEMPLATE_PLAIN, anchors: [{ id: 'a', note: '保留' }] }
    expect(normalizeProjectScriptTemplateData(old)).toEqual({
      ...old,
      image_note: PROJECT_SCRIPT_TEMPLATE_PLAIN,
      image_note_html: PROJECT_SCRIPT_TEMPLATE_HTML,
      image_note_source: PROJECT_SCRIPT_TEMPLATE_PLAIN,
    })
    expect(blockNoteRichHtml(old)).toBe(PROJECT_SCRIPT_TEMPLATE_HTML)
    expect(normalizeProjectScriptTemplateData({ ...old, image_note: '已有备注' })).toBeNull()
    expect(normalizeProjectScriptTemplateData({ ...old, image_note_html: '<h3><b>动作与引导</b></h3>' })).toBeNull()
    expect(normalizeProjectScriptTemplateData({ ...old, image_note_source: '用户改写' })).toBeNull()
    expect(normalizeProjectScriptTemplateData({ image_note: LEGACY_PROJECT_SCRIPT_TEMPLATE_PLAIN })).toEqual({
      image_note: PROJECT_SCRIPT_TEMPLATE_PLAIN,
      image_note_html: PROJECT_SCRIPT_TEMPLATE_HTML,
      image_note_source: PROJECT_SCRIPT_TEMPLATE_PLAIN,
    })
    expect(normalizeProjectScriptTemplateData({ image_note: '旧备注', image_note_html: '<b>旧备注</b>' })).toBeNull()
    expect(normalizeProjectScriptTemplateData(undefined)).toBeNull()
    expect(blockNoteRichHtml({ ...old, image_note: '用户改写后的备注' })).toBe('用户改写后的备注')
  })

  it('新增灵感图仅在缺少备注文字时写入固定模板，保留锚点与其他数据且不覆盖已有备注', () => {
    const anchors = [{ id: 'a', x: .3, y: .4, note: '保留锚点' }]
    expect(ensureProjectScriptTemplate(undefined)).toEqual({
      image_note: PROJECT_SCRIPT_TEMPLATE_PLAIN,
      image_note_html: PROJECT_SCRIPT_TEMPLATE_HTML,
      image_note_source: PROJECT_SCRIPT_TEMPLATE_PLAIN,
    })
    expect(ensureProjectScriptTemplate({ anchors, camera: 'X-T5' })).toEqual({
      anchors,
      camera: 'X-T5',
      image_note: PROJECT_SCRIPT_TEMPLATE_PLAIN,
      image_note_html: PROJECT_SCRIPT_TEMPLATE_HTML,
      image_note_source: PROJECT_SCRIPT_TEMPLATE_PLAIN,
    })
    expect(ensureProjectScriptTemplate({ image_note: '  \n ', anchors })).not.toBeNull()
    expect(ensureProjectScriptTemplate({ image_note: '已有备注', anchors })).toBeNull()
    expect(ensureProjectScriptTemplate({ image_note: '已有备注', image_note_source: '已有备注', image_note_html: '<b>已有备注</b>' })).toBeNull()
    expect(ensureProjectScriptTemplate({ image_note: '', image_note_source: '旧来源', image_note_html: '<b>旧内容</b>' })).not.toBeNull()
  })
})
