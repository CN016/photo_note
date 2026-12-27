import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开命名空间，用于锁定新页面的中英文键集合一致。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('策划详情编辑与预览', () => {
  it('默认编辑模式，不显示拍摄照片列表但保留总张数与添加加号', () => {
    const page = source('../views/ProjectPreviewPage.vue')
    expect(page).toContain("const previewMode = computed(() => route.query.mode === 'preview')")
    expect(page).toContain('const editMode = computed(() => !previewMode.value)')
    expect(page).not.toContain('project-preview-photo-grid')
    expect(page).not.toContain('ScriptPhotoTile')
    expect(page).toContain('project-preview-photo-summary')
    expect(page).toContain("t('projectPreview.photoCount', { count: items.length })")
    expect(page).toContain('project-preview-add')
    expect(page).toContain('@command="handleAddCommand"')
    expect(page).toContain("t('projectPreview.addLocal')")
    expect(page).toContain("t('projectPreview.addLibrary')")
    expect(page).toContain('ProjectInspirationPicker')
    expect(page).toContain('createProjectInspiration')
    expect(page).toContain('ProjectScriptPager')
    expect(page).not.toContain('ProjectCoverImage')
    expect(page).not.toContain('ProjectEditorPage')
  })

  it('图片块使用无边框富文本编辑，编辑态点击图片进入灵感详情并带返回地址', () => {
    const block = source('../components/ProjectScriptBlock.vue')
    expect(block).toContain('InlineRichText')
    expect(block).toContain('project-script-block-copy')
    expect(block).toContain("emit('open-image')")
    expect(block).toContain("emit('update-note', $event)")
    expect(block).toContain("emit('update-anchor', anchor.rawIndex, $event)")
    const page = source('../views/ProjectPreviewPage.vue')
    expect(page).toContain("path: `/inspirations/${encodeURIComponent(item.record.business_id)}`")
    expect(page).toContain("returnTo: `/projects/${encodeURIComponent(projectID.value)}`")
    expect(page).toContain('@update-note="handleNoteUpdate"')
    expect(page).toContain('@update-anchor="handleAnchorUpdate"')
    expect(page).toContain('image_note_html')
    expect(page).toContain('refreshScriptItems')
  })

  it('编辑/预览模式共用页面，预览模式图片全屏缩放且不渲染编辑输入框', () => {
    const page = source('../views/ProjectPreviewPage.vue')
    expect(page).toContain('async function togglePreviewMode')
    expect(page).toContain("query.mode = 'preview'")
    expect(page).toContain('ScriptPhotoLightbox')
    expect(page).toContain(':edit-mode="editMode"')
    const block = source('../components/ProjectScriptBlock.vue')
    expect(block).toContain('const textEditable = computed(() => props.editMode && Boolean(record.value))')
    expect(block).toContain('v-if="textEditable"')
  })

  it('固定高度脚本模块支持 1x2/2x2/3x3 矩阵、捏合重排、滑动翻页和下一页预加载', () => {
    const pager = source('../components/ProjectScriptPager.vue')
    expect(pager).toContain('PROJECT_SCRIPT_LAYOUTS')
    expect(pager).toContain('onWindowPointerMove')
    expect(pager).toContain('nextProjectScriptLayoutForPinch')
    expect(pager).toContain('projectScriptPageAfterSwipe')
    expect(pager).toContain('translate3d')
    expect(pager).toContain('preloadPage(currentPage.value + 1)')
    expect(pager).toContain('isMountedPage')
    expect(pager).toContain('height: clamp(460px, 66dvh, 620px)')
    expect(pager).toContain('project-script-layouts')
  })

  it('旧编辑器路由重定向到策划详情，脚本入口进入预览模式，脚本页继续承载灵感库脚本', () => {
    const router = source('../router.ts')
    expect(router).toContain("path: '/projects/:id/edit', name: 'project-editor', redirect")
    expect(router).toContain("path: '/projects/:id', name: 'project-preview'")
    expect(router).toContain("mode: 'preview'")
    expect(router).toContain("path: '/scripts'")
    const projects = source('../views/ProjectsPage.vue')
    expect(projects).toContain("query: { mode: 'preview' }")
    const gallery = source('../views/GalleryPage.vue')
    expect(gallery).not.toContain('/projects/${projectID}/edit')
    const shootPlan = source('../views/ShootPlanPage.vue')
    expect(shootPlan).not.toContain('/edit`')
    const editor = source('../views/EditorPage.vue')
    expect(editor).toContain('detailBackTarget')
    expect(editor).toContain("returnTo.startsWith('/projects/')")
  })

  it('文案使用独立命名空间并保证中英文键一致', () => {
    const index = source('../i18n/index.ts')
    expect(index).toContain('projectPreview: projectPreviewZh')
    expect(index).toContain('projectPreview: projectPreviewEn')
    const zh = JSON.parse(source('../i18n/project-preview.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('../i18n/project-preview.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    for (const key of ['addLocal', 'addLibrary', 'preview', 'layout1x2', 'layout2x2', 'layout3x3', 'pageIndicator', 'notePlaceholder', 'anchorPlaceholder', 'saveSaved', 'saveError']) {
      expect(zh[key]).toBeTruthy()
      expect(en[key]).toBeTruthy()
    }
  })
})
