import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = source('../views/ProjectsPage.vue')
const zh = JSON.parse(source('../i18n/projects.zh-CN.json')) as Record<string, unknown>
const en = JSON.parse(source('../i18n/projects.en-US.json')) as Record<string, unknown>

describe('项目列表紧凑信息卡与轻量状态筛选', () => {
  it('状态筛选用文字、语义色点和底部指示线，不再使用厚重的胶囊底板', () => {
    expect(page).toContain("const shotStatuses: ProjectShotStatus[] = ['unfinished', 'in_progress', 'completed']")
    expect(page).toContain('class="project-status-filters"')
    expect(page).toContain('class="project-status-dot"')
    expect(page).toContain('class="is-all"')
    expect(page).toContain(':aria-pressed="activeShotStatus === status"')
    expect(page).toContain('projects.shotStatus.${status}')
    expect(page).toContain('.project-status-filters button[aria-pressed=true] { color: var(--ink); font-weight: 600; }')
    expect(page).toContain('.project-status-filters button[aria-pressed=true]::after')
    expect(page).toContain('.project-status-filters .is-unfinished { --status-tone: var(--danger); }')
    expect(page).toContain('.project-status-filters .is-in_progress { --status-tone: var(--warning); }')
    expect(page).toContain('.project-status-filters .is-completed { --status-tone: var(--success); }')
    expect(page).not.toContain('grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2px; width: min(100%, 480px)')
    expect(page).not.toContain('class="project-status-groups"')
    expect(page).not.toContain('projectWorkflowProgress')
  })

  it('卡片压成标题、拍摄信息与底部操作三行，显示内容、时间、地点和实际照片进度', () => {
    expect(page).toContain('class="project-card-head"')
    expect(page).toContain('class="project-card-details"')
    expect(page).toContain('cardContent(record)')
    expect(page).toContain('cardTime(record)')
    expect(page).toContain('cardLocation(record)')
    expect(page).toContain('<el-icon aria-hidden="true"><Calendar /></el-icon>')
    expect(page).toContain('<el-icon aria-hidden="true"><Location /></el-icon>')
    expect(page).toContain("t('projects.card.contentPending')")
    expect(page).toContain("t('projects.card.timePending')")
    expect(page).toContain("t('projects.card.locationPending')")
    expect(page).toContain('role="progressbar"')
    expect(page).toContain('record.shot_done')
    expect(page).toContain('record.shot_total')
    expect(page).toContain('padding: 10px 12px 8px 14px;')
    expect(page).not.toContain('ProjectCoverImage')
    expect(page).not.toContain('project-card-copy')
    expect(page).not.toContain('project-shoot-meta')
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

  it('卡片占位文案均通过中英文同键语言包提供', () => {
    for (const locale of [zh, en]) {
      const card = locale.card as Record<string, string>
      expect(Object.keys(card).sort()).toEqual(['contentPending', 'locationPending', 'timePending'])
      for (const value of Object.values(card)) expect(value.trim()).not.toBe('')
    }
    expect((zh.card as Record<string, string>).timePending).toBe('时间待定')
    expect((en.card as Record<string, string>).timePending).toBe('Time not set')
  })
})
