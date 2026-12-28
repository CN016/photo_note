import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from './stores/auth'
import { checkBackendAvailability } from './backendHealth'
import { api } from './api/client'
import { isWindowsPC } from '../../../packages/platform-adapters'

/** Windows 客户端从交付开始，登录和恢复会话均回到同一入口，不接受外部跳转参数。 */
export function defaultAuthenticatedRoute(): string {
  if (isWindowsPC()) return '/delivery'
  const isMobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches
  return isMobile ? '/workbench' : '/inspirations'
}

/** 页面边界按账号、灵感图列表、批量新增和编辑工作区拆分，适合后续壳应用复用。 */
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: defaultAuthenticatedRoute },
    { path: '/login', name: 'login', component: () => import('./views/LoginPage.vue'), meta: { public: true } },
    { path: '/register', name: 'register', component: () => import('./views/RegisterPage.vue'), meta: { public: true } },
    { path: '/maintenance', name: 'maintenance', component: () => import('./views/BackendMaintenancePage.vue'), meta: { public: true, maintenance: true } },
    { path: '/book/:shareToken', name: 'public-booking', component: () => import('./views/PublicBookingPage.vue'), meta: { public: true } },
    { path: '/q/:token', name: 'public-questionnaire', component: () => import('./views/PublicQuestionnairePage.vue'), meta: { public: true } },
    { path: '/p/:shareToken', name: 'public-portfolio', component: () => import('./views/PublicPortfolioPage.vue'), meta: { public: true } },
    // r44：“交付”底栏入口为汇总页（作品集 / 选片项目）；原交付工作区列表迁至 /delivery/tasks，任务详情地址保持不变。
    { path: '/delivery', name: 'delivery', component: () => import('./views/DeliveryHubPage.vue') },
    { path: '/delivery/tasks', name: 'delivery-tasks', component: () => import('./views/DeliveryPage.vue'), meta: { standalone: true } },
    { path: '/delivery/tasks/:id', name: 'delivery-task', component: () => import('./views/DeliveryPage.vue'), meta: { standalone: true } },
    { path: '/d/:token', name: 'public-delivery', component: () => import('./views/PublicDeliveryPage.vue'), meta: { public: true, standalone: true } },
    { path: '/portfolios', name: 'portfolios', component: () => import('./views/PortfolioPage.vue') },
    { path: '/portfolios/:id', name: 'portfolio-detail', component: () => import('./views/PortfolioPage.vue') },
    { path: '/workbench', name: 'workbench', component: () => import('./views/WorkbenchPage.vue') },
    { path: '/collage', name: 'collage', component: () => import('./views/CollagePage.vue') },
    { path: '/inspirations', name: 'gallery', component: () => import('./views/GalleryPage.vue') },
    { path: '/inspirations/statistics', name: 'inspiration-statistics', component: () => import('./views/InspirationStatisticsPage.vue') },
    { path: '/inspirations/new', name: 'new-inspiration', component: () => import('./views/InspirationUploadPage.vue') },
    { path: '/inspirations/:id', name: 'edit-inspiration', component: () => import('./views/EditorPage.vue') },
    {
      path: '/scripts',
      name: 'scripts',
      component: () => import('./views/ScriptBrowserPage.vue'),
      meta: { standalone: true },
      // 策划脚本统一进入策划详情页的预览模式；/scripts 仅继续承载灵感库脚本。
      beforeEnter: to => {
        const project = to.query.project
        return typeof project === 'string' && project.trim()
          ? { name: 'project-preview', params: { id: project.trim() }, query: { mode: 'preview' } }
          : true
      },
    },
    { path: '/ledger', name: 'ledger', component: () => import('./views/LedgerPage.vue') },
    { path: '/schedule', name: 'schedule', component: () => import('./views/SchedulePage.vue') },
    { path: '/plans', name: 'plans', component: () => import('./views/PlansPage.vue') },
    { path: '/projects', name: 'projects', component: () => import('./views/ProjectsPage.vue') },
    { path: '/project-reviews', name: 'project-reviews', component: () => import('./views/ProjectReviewsPage.vue') },
    { path: '/project-reviews/:id', name: 'project-review-editor', component: () => import('./views/ProjectReviewEditorPage.vue') },
    { path: '/projects/:id/shoot-plan', name: 'project-shoot-plan', component: () => import('./views/ShootPlanPage.vue') },
    // 旧完整编辑器已由策划详情页默认编辑模式取代；保留旧地址重定向以兼容既有链接。
    { path: '/projects/:id/edit', name: 'project-editor', redirect: to => ({ name: 'project-preview', params: to.params, query: to.query }) },
    { path: '/projects/:id', name: 'project-preview', component: () => import('./views/ProjectPreviewPage.vue'), meta: { standalone: true } },
    { path: '/messages', name: 'messages', component: () => import('./views/MessagesPage.vue') },
    { path: '/planning-messages', name: 'planning-messages', component: () => import('./views/PlanningMessagesPage.vue') },
    { path: '/profile', name: 'profile', component: () => import('./views/ProfilePage.vue') },
    { path: '/spaces', name: 'spaces', component: () => import('./views/SpacesPage.vue') },
    { path: '/organizations', name: 'organizations', component: () => import('./views/OrganizationsPage.vue') },
    { path: '/organization-console', name: 'organization-console', component: () => import('./views/ConsolePage.vue') },
    { path: '/organization-console/inspirations/:id', name: 'organization-edit-inspiration', component: () => import('./views/EditorPage.vue') },
    { path: '/atelier-7f3c9a2e/inspirations/:id', name: 'platform-edit-inspiration', component: () => import('./views/EditorPage.vue') },
    { path: '/atelier-7f3c9a2e', name: 'atelier-console', component: () => import('./views/ConsolePage.vue') },
    { path: '/:pathMatch(.*)*', redirect: defaultAuthenticatedRoute },
  ],
})

/** 导航前确认服务可达并恢复登录态，避免离线时进入需要数据的页面。 */
router.beforeEach(async to => {
  const backendAvailable = await checkBackendAvailability()
  if (!backendAvailable && to.name !== 'maintenance') {
    if (to.fullPath && to.fullPath !== '/maintenance') sessionStorage.setItem('photo-nini.maintenance-return-path', to.fullPath)
    return { name: 'maintenance', replace: true }
  }
  if (backendAvailable && to.name === 'maintenance') {
    const previous = sessionStorage.getItem('photo-nini.maintenance-return-path')
    sessionStorage.removeItem('photo-nini.maintenance-return-path')
    return previous?.startsWith('/') && !previous.startsWith('//') && previous !== '/maintenance' ? previous : '/login'
  }
  if (!backendAvailable && to.name === 'maintenance') return true
  const auth = useAuthStore()
  // 首次恢复失败后转入登录恢复页时，不要在导航守卫里再等待一轮刷新；重试由页面按钮明确触发。
  if (!(to.name === 'login' && auth.recoveryPending)) await auth.initialize()
  if (to.meta.public && auth.user && to.name !== 'public-booking' && to.name !== 'public-portfolio' && to.name !== 'public-delivery' && to.name !== 'public-questionnaire') return defaultAuthenticatedRoute()
  if (!to.meta.public && !auth.user) return '/login'
  if (to.name === 'atelier-console' || to.name === 'platform-edit-inspiration') {
    try {
      auth.user = await api.currentUser()
    } catch {
      return auth.user ? defaultAuthenticatedRoute() : '/login'
    }
    if (!auth.user.is_admin) return defaultAuthenticatedRoute()
  }
  if (['organization-console', 'organization-edit-inspiration', 'organizations'].includes(String(to.name))) {
    try { await auth.refreshProfile() } catch { return defaultAuthenticatedRoute() }
    if (!(to.name === 'organizations' && auth.user?.is_admin) && auth.user?.organization_role !== 'admin') return defaultAuthenticatedRoute()
  }
  return true
})
