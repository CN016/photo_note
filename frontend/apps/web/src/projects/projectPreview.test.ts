import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 递归展开命名空间，用于锁定新页面的中英文键集合一致。 */
function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('精简项目详情', () => {
  it('点项目先看照片网格和左文右图脚本，编辑与脚本预览各有入口', () => {
    const page = source('../views/ProjectPreviewPage.vue')
    expect(page).toContain('project-preview-photo-grid')
    expect(page).toContain('ScriptPhotoTile')
    expect(page).toContain('variant="project"')
    expect(page).toContain('project-preview-script-list')
    expect(page).toContain('openEdit')
    expect(page).toContain('openScriptPreview')
    expect(page).toContain("path: `/projects/${encodeURIComponent(projectID.value)}/edit`")
    expect(page).not.toContain('ProjectCoverImage')
  })

  it('独立预览路由使用自己的语言命名空间并保留旧编辑入口', () => {
    const router = source('../router.ts')
    expect(router).toContain("path: '/projects/:id/edit', name: 'project-editor'")
    expect(router).toContain("path: '/projects/:id', name: 'project-preview'")
    const index = source('../i18n/index.ts')
    expect(index).toContain('projectPreview: projectPreviewZh')
    expect(index).toContain('projectPreview: projectPreviewEn')
    const zh = JSON.parse(source('../i18n/project-preview.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('../i18n/project-preview.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
  })
})
