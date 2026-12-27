import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = source('../views/ProjectsPage.vue')

describe('项目列表参考图样式', () => {
  it('项目列表改用拍摄完成三态分段筛选并保留全部视图', () => {
    expect(page).toContain("const shotStatuses: ProjectShotStatus[] = ['unfinished', 'in_progress', 'completed']")
    expect(page).toContain('class="project-status-filters"')
    expect(page).toContain(':aria-pressed="activeShotStatus === status"')
    expect(page).toContain('projects.shotStatus.${status}')
    expect(page).not.toContain('class="project-status-groups"')
    expect(page).not.toContain('projectWorkflowProgress')
  })

  it('卡片去掉封面和 emoji，使用实际照片进度、可点击完成状态和脚本入口', () => {
    expect(page).toContain('role="progressbar"')
    expect(page).toContain('record.shot_done')
    expect(page).toContain('record.shot_total')
    expect(page).not.toContain('ProjectCoverImage')
    expect(page).toContain('class="project-shot-status"')
    expect(page).toContain('@click="toggleShotCompletion(record)"')
    expect(page).toContain('class="project-card-start"')
    expect(page).toContain(':to="`/projects/${record.business_id}`"')
    expect(page).toContain(':to="{ name: \'project-preview\', params: { id: record.business_id }, query: { mode: \'preview\' } }"')
    expect(page).toContain("router.push({ name: 'project-preview', params: { id: item.business_id }, query: { mode: 'preview' } })")
  })

  it('顶部为搜索开关和新建入口，搜索框按需展开；新建后进入策划详情编辑模式', () => {
    expect(page).toContain('const searchOpen = ref(false)')
    expect(page).toContain('v-if="searchOpen" class="projects-search"')
    expect(page).toContain('@click="toggleSearch"')
    expect(page).toContain('@click="openCreate"')
    expect(page).toContain('`/projects/${project.business_id}`')
    expect(page).not.toContain('`/projects/${project.business_id}/edit`')
    expect(page).not.toContain('CreateFab')
  })
})
