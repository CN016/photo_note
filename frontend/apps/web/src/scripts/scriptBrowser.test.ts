import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { extractProjectImages } from './projectImages'
import { scriptCardText } from './scriptText'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开语言文件键，确保新页面中英文贡献同一组键。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('脚本浏览数据', () => {
  it('按正文顺序提取灵感图和图片附件，保留重复引用并跳过非图片附件', () => {
    const document = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '策划正文' }] },
        { type: 'inspirationImage', attrs: { src: 'inspiration://insp-2', width: 80, shotCompleted: true } },
        { type: 'projectAttachment', attrs: { storekey: 'file-1', fileName: '现场参考.jpg', contentType: 'image/jpeg' } },
        { type: 'projectAttachment', attrs: { storekey: 'file-2', fileName: '方案.pdf', contentType: 'application/pdf' } },
        {
          type: 'table',
          content: [{
            type: 'tableRow',
            content: [{
              type: 'tableCell',
              content: [
                { type: 'inspirationImage', attrs: { src: 'inspiration://insp-1' } },
                { type: 'inspirationImage', attrs: { src: 'inspiration://insp-1' } },
              ],
            }],
          }],
        },
      ],
    }

    expect(extractProjectImages(document)).toEqual([
      { kind: 'inspiration', inspirationId: 'insp-2', nodePath: [1], shotCompleted: true },
      { kind: 'attachment', storekey: 'file-1', fileName: '现场参考.jpg', nodePath: [2], shotCompleted: false },
      { kind: 'inspiration', inspirationId: 'insp-1', nodePath: [4, 0, 0, 0], shotCompleted: false },
      { kind: 'inspiration', inspirationId: 'insp-1', nodePath: [4, 0, 0, 1], shotCompleted: false },
    ])
  })

  it('卡片左侧只读取现有整图备注和有效锚点文字', () => {
    const text = scriptCardText({
      image_note: '  蓝调时刻的街角。  ',
      anchors: [
        { id: 'a', x: 0.2, y: 0.3, note: '人物位置\n站在侧逆光里' },
        { id: 'b', x: 0.6, y: 0.7, note: '   ' },
        { id: 'c', x: 0.8, y: 0.2, note: '天空层次' },
      ],
    })

    expect(text.note).toBe('蓝调时刻的街角。')
    expect(text.anchors).toEqual([
      { id: 'a', title: '人物位置', description: '站在侧逆光里' },
      { id: 'c', title: '天空层次', description: '' },
    ])
  })

  it('无备注和锚点时返回空文字，不虚构描述', () => {
    expect(scriptCardText(undefined)).toEqual({ note: '', anchors: [] })
    expect(scriptCardText({})).toEqual({ note: '', anchors: [] })
    expect(scriptCardText({ image_note: null, anchors: [] })).toEqual({ note: '', anchors: [] })
  })

  it('旧版策划脚本模板在脚本浏览卡片中展示为新文案，用户自定义备注保持原样', () => {
    const old = {
      image_note: '动作与引导\n点击填写动作与引导\n拍摄方法\n点击填写拍摄方法',
      image_note_html: '<h3>动作与引导</h3><ul><li>点击填写动作与引导</li></ul><h3>拍摄方法</h3><ul><li>点击填写拍摄方法</li></ul>',
      image_note_source: '动作与引导\n点击填写动作与引导\n拍摄方法\n点击填写拍摄方法',
    }
    expect(scriptCardText(old).note).toBe('引导：\n\n拍摄方法：')
    expect(scriptCardText({ ...old, image_note: '自定义' }).note).toBe('自定义')
  })

  it('脚本浏览页面的中英文键集合一致', () => {
    const zh = JSON.parse(source('../i18n/scripts.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('../i18n/scripts.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
  })

  it('拍摄统计提供脚本浏览入口，策划卡片提供拍摄模式入口，灵感库移除顶部子菜单', () => {
    const gallery = source('../views/GalleryPage.vue')
    expect(gallery).not.toContain('to="/scripts"')
    expect(gallery).not.toContain('gallery-subnav')
    expect(source('../views/InspirationStatisticsPage.vue')).toContain('to="/scripts"')
    expect(source('../views/ProjectEditorPage.vue')).toContain("name: 'scripts'")
    expect(source('../views/ProjectsPage.vue')).toContain("t('projects.shootingMode')")
    expect(source('../views/ProjectsPage.vue')).not.toContain('command="scripts"')
    expect(source('../router.ts')).toContain("path: '/scripts'")
    expect(source('../i18n/index.ts')).toContain('scripts: scriptsZh')
  })

  it('脚本卡片采用参考图的衬线标题栏、编号代码并保留锚点图片', () => {
    const card = source('../components/ScriptCard.vue')
    expect(card).toContain('script-card-meta')
    expect(card).toContain("t('scripts.scriptLabel'")
    expect(card).toContain('show-anchors')
    expect(card).toContain('--font-editorial')
    expect(card).toContain("variant?: 'default' | 'project'")
    expect(card).toContain('is-project')
  })

  it('项目脚本预览使用 1/2/4 照片网格、双击完成和爱心反馈', () => {
    const page = source('../views/ScriptBrowserPage.vue')
    expect(page).toContain('ScriptPhotoGrid')
    expect(page).toContain('photoLayout')
    expect(page).toContain('togglePhotoCompletion')
    expect(page).toContain('HeartBurst')
    expect(page).toContain("label: 'scripts.layoutOne'")
    expect(page).toContain("label: 'scripts.layoutTwo'")
    expect(page).toContain("label: 'scripts.layoutFour'")
    const grid = source('../components/ScriptPhotoGrid.vue')
    expect(grid).toContain('is-layout-4')
    expect(grid).toContain('emit(\'toggle\', index)')
    expect(grid).toContain("t('scripts.photoGridLabel')")
  })
})
