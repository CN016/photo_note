import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = source('../views/ProjectsPage.vue')

describe('项目列表参考图样式', () => {
  it('保留现有项目状态，只改为参考图的分段控件', () => {
    expect(page).toContain("const statuses: ProjectStatus[] = ['unfinished', 'executed', 'completed']")
    expect(page).toContain('class="project-status-filters"')
    expect(page).toContain(':aria-pressed="activeStatus === status"')
    expect(page).toContain('projects.status.${record.status}')
    expect(page).not.toContain('class="project-status-groups"')
  })

  it('卡片使用状态阶段进度条，并保留编辑和脚本浏览入口', () => {
    expect(page).toContain('role="progressbar"')
    expect(page).toContain('projectWorkflowProgress(record.status)')
    expect(page).toContain('class="project-card-start"')
    expect(page).toContain(':to="`/projects/${record.business_id}`"')
    expect(page).toContain(':to="{ name: \'scripts\', query: { project: record.business_id } }"')
  })

  it('顶部为搜索开关和新建入口，搜索框按需展开', () => {
    expect(page).toContain('const searchOpen = ref(false)')
    expect(page).toContain('v-if="searchOpen" class="projects-search"')
    expect(page).toContain('@click="toggleSearch"')
    expect(page).toContain('@click="openCreate"')
    expect(page).not.toContain('CreateFab')
  })
})
