<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElNotification } from 'element-plus'
import { Calendar, ChatDotRound, Clock, Files, FolderOpened, List, Notebook, Picture, PictureFilled, Setting, User, UserFilled, Expand, Close, Grid, TrendCharts } from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import { useAppShellStore } from '../stores/appShell'
import LanguageSwitcher from './LanguageSwitcher.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'
import InspirationGoalReminder from './InspirationGoalReminder.vue'
import { navigationDrawer, setNavigationDrawer, setDrawerDragProgress, drawerRelease, drawerListRoutes } from '../navigationDrawer'
import { ensureNotificationSession } from '../notificationSession'

const { t } = useI18n()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const appShell = useAppShellStore()
const avatarSrc = computed(() => {
  const user = auth.user
  return user && appShell.avatarBusinessID === user.business_id && appShell.avatarStoreKey === user.avatar_key ? appShell.avatarSrc : ''
})
const unreadCount = computed(() => appShell.unreadCount)
const drawerPanel = ref<HTMLElement>()
const isDrawer = computed(() => navigationDrawer.progress > 0 || navigationDrawer.dragging)
const drawerWidth = () => Math.min(320, window.innerWidth * 0.86)
/** 关闭状态只在左边缘接管右滑，把其余区域的右滑留给一级栏目切换。 */
const DRAWER_EDGE = 28
let gesture: { x: number; y: number; base: number; progress: number; claimed: boolean } | null = null
let suppressClick = false
let restoreFocus: HTMLElement | null = null
let oldOverflow = ''
/** 锁定方向后逐帧跟手；表单、可横滚容器、弹层和已缩放画布保留原手势。 */
function startDrawer(event: TouchEvent) {
  gesture = null
  if (event.touches.length !== 1 || (!isDrawer.value && !drawerListRoutes.has(String(route.name)))) return
  const target = event.target as HTMLElement
  if (target.closest('input,textarea,select,button,[role="slider"],[role="combobox"],.el-overlay,.el-popper,[data-content-zoom-ignore]')) return
  if (!isDrawer.value && document.querySelector('.el-overlay:not([style*="display: none"])')) return
  for (let node: HTMLElement | null = target; node && node !== document.body; node = node.parentElement) {
    if (Number(node.style.zoom || 1) > 1) return
    const style = getComputedStyle(node)
    if (node.scrollWidth > node.clientWidth + 2 && ['auto', 'scroll'].includes(style.overflowX)) return
  }
  const point = event.touches[0]!
  if (!isDrawer.value && point.clientX > DRAWER_EDGE) return
  gesture = { x: point.clientX, y: point.clientY, base: navigationDrawer.progress, progress: navigationDrawer.progress, claimed: false }
}
function moveDrawer(event: TouchEvent) {
  if (!gesture) return
  if (event.touches.length !== 1) { cancelDrawer(); return }
  const dx = event.touches[0]!.clientX - gesture.x, dy = event.touches[0]!.clientY - gesture.y
  if (!gesture.claimed) {
    if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { gesture = null; return }
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    if (gesture.base === 0 && dx < 0) { gesture = null; return }
    gesture.claimed = true; navigationDrawer.dragging = true
  }
  event.preventDefault()
  gesture.progress = Math.max(0, Math.min(1, gesture.base + dx / drawerWidth()))
  // 拖动阶段只写 CSS 变量，避免 AppHeader 与 App 每个触摸帧都执行 Vue 渲染。
  setDrawerDragProgress(gesture.progress)
}
function endDrawer(event: TouchEvent) {
  if (!gesture) return
  const current = gesture; gesture = null
  if (!current.claimed) return
  event.preventDefault(); event.stopImmediatePropagation()
  suppressClick = true
  window.setTimeout(() => { suppressClick = false }, 400)
  setNavigationDrawer(drawerRelease(current.progress, current.base === 0))
}
function resizeDrawer() { gesture = null; setNavigationDrawer(false) }
function cancelDrawer() { if (gesture) setNavigationDrawer(gesture.base === 1); gesture = null }
function preventGestureClick(event: MouseEvent) { if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); suppressClick = false } }
/** 抽屉支持Escape、Tab循环以及关闭后焦点恢复；语言下拉的独立弹层保留自身键盘处理。 */
function drawerKey(event: KeyboardEvent) {
  if (!isDrawer.value) return
  if (event.key === 'Escape') { event.preventDefault(); setNavigationDrawer(false) }
  if (event.key !== 'Tab' || (event.target as HTMLElement).closest('.el-popper')) return
  const nodes = [...(drawerPanel.value?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),[tabindex="0"]') ?? [])].filter(node => node.getClientRects().length)
  const first = nodes[0], last = nodes[nodes.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
}
watch(isDrawer, async open => {
  if (open) {
    restoreFocus = document.activeElement as HTMLElement; oldOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    await nextTick(); if (isDrawer.value) drawerPanel.value?.querySelector<HTMLButtonElement>('.drawer-close')?.focus()
  } else { document.body.style.overflow = oldOverflow; if (restoreFocus?.isConnected) restoreFocus.focus() }
})
watch(() => route.fullPath, () => { gesture = null; setNavigationDrawer(false) })
watch(() => [auth.sessionID, auth.orgid, auth.sessionVersion], () => { gesture = null; setNavigationDrawer(false) })
onMounted(() => {
  window.addEventListener('resize', resizeDrawer)
  document.addEventListener('touchstart', startDrawer, { capture: true, passive: true })
  document.addEventListener('touchmove', moveDrawer, { capture: true, passive: false })
  document.addEventListener('touchend', endDrawer, { capture: true, passive: false })
  document.addEventListener('touchcancel', cancelDrawer, true)
  document.addEventListener('click', preventGestureClick, true)
  document.addEventListener('keydown', drawerKey, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', resizeDrawer)
  document.removeEventListener('touchstart', startDrawer, true); document.removeEventListener('touchmove', moveDrawer, true)
  document.removeEventListener('touchend', endDrawer, true); document.removeEventListener('touchcancel', cancelDrawer, true)
  document.removeEventListener('click', preventGestureClick, true); document.removeEventListener('keydown', drawerKey, true)
  if (isDrawer.value) document.body.style.overflow = oldOverflow
  setNavigationDrawer(false)
})
let stopNotificationListener: (() => void) | null = null

/** 页面切换时复用 store 内的数据；只有账号首次出现或变化时才建立头像缓存和全局轮询。 */
watch(() => auth.user ? [auth.user.business_id, auth.user.avatar_key, auth.orgid, auth.sessionVersion] as const : null, identity => {
  stopNotificationListener?.()
  stopNotificationListener = null
  if (!identity) {
    appShell.reset()
    return
  }
  const [businessID, storekey] = identity
  void ensureNotificationSession().catch(() => { /* 通知初始化失败不影响登录、头像或业务页面。 */ })
  void appShell.ensureAvatar(businessID, storekey)
  stopNotificationListener = appShell.subscribeToNewNotifications(() => {
    ElNotification({
      title: t('common.newMessage'),
      message: t('common.openMessageCenter'),
      type: 'info',
      duration: 5000,
      onClick: () => { void router.push('/messages') },
    })
  })
  appShell.startNotificationPolling(businessID)
}, { immediate: true })

/** 重试仅发生于已登录状态；通知接口401不触发Web刷新，下一次正常Web刷新或回到前台再尝试。 */
const retryNoticeSession = () => { if (auth.user) void ensureNotificationSession().catch(() => {}) }
window.addEventListener('focus', retryNoticeSession)
window.addEventListener('photo-nini-session-updated', retryNoticeSession)
onBeforeUnmount(() => {
  stopNotificationListener?.()
  window.removeEventListener('focus', retryNoticeSession)
  window.removeEventListener('photo-nini-session-updated', retryNoticeSession)
})

/** 浏览器无法解码头像时同步切换所有共享位置的昵称首字母回退。 */
function fallbackAvatar() {
  if (auth.user) appShell.markAvatarUnavailable(auth.user.business_id, auth.user.avatar_key)
}

/** 撤销服务端会话后返回登录页；失败时仍清除本机令牌并显示提示。 */
async function signOut() {
  let failed = false
  try { await auth.signOut() } catch { failed = true }
  await router.replace(failed ? { name: 'login', query: { logout: 'failed' } } : '/login')
}

function active(path: string): boolean {
  if (path === '/inspirations') return route.path === '/inspirations' || route.path.startsWith('/inspirations/')
  if (path === '/portfolios') return route.path === '/portfolios' || route.path.startsWith('/portfolios/')
  if (path === '/projects') return route.path === '/projects' || route.path.startsWith('/projects/') || route.path.startsWith('/project-reviews')
  if (path === '/delivery') return route.path === '/delivery' || route.path.startsWith('/delivery/')
  return route.path === path
}

/** 详情页仍属于对应一级栏目；只有一级入口本身才标记为当前页面。 */
function ariaCurrent(path: string): 'page' | 'location' | undefined {
  if (!active(path)) return undefined
  return 'page'
}

/** 交付包含作品集与选片项目，我的包含账户资料、收支与消息；底栏在对应子页面保持高亮。 */
function mobileActive(path: string): boolean {
  if (path === '/inspirations') return active('/inspirations')
  if (path === '/projects') return active('/projects')
  if (path === '/delivery') {
    return route.path === '/delivery' || route.path.startsWith('/delivery/') || route.path === '/portfolios' || route.path.startsWith('/portfolios/')
  }
  if (path === '/profile') {
    return route.path === '/profile' || route.path.startsWith('/profile/') ||
      route.path === '/ledger' || route.path.startsWith('/ledger/') ||
      route.path === '/messages' || route.path.startsWith('/messages/') ||
      route.path === '/planning-messages' || route.path.startsWith('/planning-messages/')
  }
  return false
}

/** 底栏固定为灵感库、策划、交付、我的四个一级入口；子页面使用栏目级无障碍状态，仅落入一级落地页时标记 page。 */
function ariaMobileCurrent(path: string): 'page' | 'location' | undefined {
  if (!mobileActive(path)) return undefined
  return route.path === path ? 'page' : 'location'
}
</script>

<template>
  <button v-if="drawerListRoutes.has(String(route.name)) && !route.meta.standalone" class="mobile-list-menu-trigger" type="button" :aria-label="t('common.openNavigation')" aria-controls="app-navigation-drawer" :aria-expanded="isDrawer" @click="setNavigationDrawer(true)">
    <span class="mobile-menu-bars" aria-hidden="true"><span></span><span></span><span></span></span>
    <span v-if="unreadCount" class="mobile-list-menu-unread-dot" aria-hidden="true" />
  </button>
  <button v-if="route.name === 'delivery-tasks'" class="standalone-menu-trigger" type="button" :aria-label="t('common.openNavigation')" @click="setNavigationDrawer(true)"><el-icon><Expand /></el-icon></button>
  <div class="navigation-backdrop" :class="{ 'drawer-visible': isDrawer, 'drawer-dragging': navigationDrawer.dragging }" aria-hidden="true" @click="setNavigationDrawer(false)" />
  <aside id="app-navigation-drawer" ref="drawerPanel" class="app-navigation" :class="{ 'drawer-visible': isDrawer, 'drawer-dragging': navigationDrawer.dragging, 'standalone-navigation': route.meta.standalone }" :role="isDrawer ? 'dialog' : undefined" :aria-modal="isDrawer ? true : undefined" :aria-label="t('common.navigation')">
    <div class="drawer-account-heading"><RouterLink to="/profile" class="drawer-profile"><el-avatar :size="44" :src="avatarSrc || undefined" @error="fallbackAvatar">{{ auth.user?.nickname.slice(0, 1) }}</el-avatar><strong>{{ auth.user?.nickname }}</strong></RouterLink><button class="drawer-close" type="button" :aria-label="t('common.closeNavigation')" @click="setNavigationDrawer(false)"><el-icon><Close /></el-icon></button></div>
    <InspirationGoalReminder />

    <nav class="desktop-nav" :aria-label="t('common.navigation')">
      <p class="nav-group-title">{{ t('common.navigationGroups.create') }}</p>
      <RouterLink class="nav-item" :class="{ active: active('/delivery') }" :aria-current="ariaCurrent('/delivery')" to="/delivery"><el-icon aria-hidden="true"><Files /></el-icon>{{ t('common.delivery') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/collage') }" :aria-current="ariaCurrent('/collage')" to="/collage"><el-icon aria-hidden="true"><Grid /></el-icon>{{ t('common.collage') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/inspirations') }" :aria-current="ariaCurrent('/inspirations')" to="/inspirations"><el-icon aria-hidden="true"><Picture /></el-icon>{{ t('common.inspirations') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/inspirations/statistics') }" :aria-current="ariaCurrent('/inspirations/statistics')" to="/inspirations/statistics"><el-icon aria-hidden="true"><TrendCharts /></el-icon>{{ t('statistics.title') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/portfolios') }" :aria-current="ariaCurrent('/portfolios')" to="/portfolios"><el-icon aria-hidden="true"><PictureFilled /></el-icon>{{ t('common.portfolios') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/projects') }" :aria-current="ariaCurrent('/projects')" to="/projects"><el-icon aria-hidden="true"><Files /></el-icon>{{ t('common.projects') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/project-reviews') }" to="/project-reviews"><el-icon aria-hidden="true"><Files /></el-icon>{{ t('reviews.title') }}</RouterLink>
      <p class="nav-group-title">{{ t('common.navigationGroups.plan') }}</p>
      <RouterLink class="nav-item" :class="{ active: active('/ledger') }" :aria-current="ariaCurrent('/ledger')" to="/ledger"><el-icon aria-hidden="true"><Clock /></el-icon>{{ t('common.ledger') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/schedule') }" :aria-current="ariaCurrent('/schedule')" to="/schedule"><el-icon aria-hidden="true"><Calendar /></el-icon>{{ t('common.schedule') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/plans') }" :aria-current="ariaCurrent('/plans')" to="/plans"><el-icon aria-hidden="true"><List /></el-icon>{{ t('common.plans') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/messages') }" :aria-current="ariaCurrent('/messages')" to="/messages"><el-icon aria-hidden="true"><ChatDotRound /></el-icon>{{ t('common.messages') }}</RouterLink>
      <RouterLink class="nav-item" :class="{ active: active('/profile') }" :aria-current="ariaCurrent('/profile')" to="/profile"><el-icon aria-hidden="true"><User /></el-icon>{{ t('common.profile') }}</RouterLink>
      <template v-if="auth.user?.is_admin || auth.user?.organization_role === 'admin'">
        <p class="nav-group-title">{{ t('common.navigationGroups.manage') }}</p>
        <RouterLink v-if="auth.user?.is_admin" class="nav-item" :class="{ active: active('/atelier-7f3c9a2e') }" :aria-current="ariaCurrent('/atelier-7f3c9a2e')" to="/atelier-7f3c9a2e"><el-icon aria-hidden="true"><Setting /></el-icon>{{ t('common.console') }}</RouterLink>
        <RouterLink v-if="auth.user?.organization_role === 'admin'" class="nav-item" :class="{ active: active('/organization-console') }" :aria-current="ariaCurrent('/organization-console')" to="/organization-console"><el-icon aria-hidden="true"><Picture /></el-icon>{{ t('common.organizationConsole') }}</RouterLink>
        <RouterLink class="nav-item" :class="{ active: active('/organizations') }" :aria-current="ariaCurrent('/organizations')" to="/organizations"><el-icon aria-hidden="true"><User /></el-icon>{{ t('common.organizations') }}</RouterLink>
      </template>
    </nav>
    <div class="navigation-account">
      <RouterLink to="/spaces" class="nav-item">{{ t('common.spaces') }} · {{ auth.orgid === -1 ? t('spaces.personal') : auth.orgid }}</RouterLink>


      <el-button class="sign-out" text @click="signOut">{{ t('common.logout') }}</el-button>
    </div>

    <footer class="drawer-preferences">
      <div class="drawer-preferences-row"><LanguageSwitcher :teleported="false" /><ThemeSwitcher /></div>
    </footer>
  </aside>
  <!-- 底栏独立于抽屉，避免继承抽屉的隐藏、位移和滚动状态。 -->
  <div v-if="!route.meta.standalone && !['edit-inspiration', 'organization-edit-inspiration', 'platform-edit-inspiration'].includes(String(route.name))" class="mobile-navigation-bar">
    <nav class="mobile-nav" :inert="isDrawer" :aria-label="t('common.mobileNavigation')">
      <RouterLink class="mobile-nav-item" :class="{ active: mobileActive('/inspirations') }" :aria-current="ariaMobileCurrent('/inspirations')" :aria-label="t('common.mobileInspirations')" :title="t('common.mobileInspirations')" to="/inspirations"><el-icon aria-hidden="true"><PictureFilled v-if="mobileActive('/inspirations')" /><Picture v-else /></el-icon><span class="mobile-nav-label">{{ t('common.mobileInspirations') }}</span></RouterLink>
      <RouterLink class="mobile-nav-item" :class="{ active: mobileActive('/projects') }" :aria-current="ariaMobileCurrent('/projects')" :aria-label="t('common.mobileProjects')" :title="t('common.mobileProjects')" to="/projects"><el-icon aria-hidden="true"><Notebook /></el-icon><span class="mobile-nav-label">{{ t('common.mobileProjects') }}</span></RouterLink>
      <RouterLink class="mobile-nav-item" :class="{ active: mobileActive('/delivery') }" :aria-current="ariaMobileCurrent('/delivery')" :aria-label="t('common.mobileDelivery')" :title="t('common.mobileDelivery')" to="/delivery"><el-icon aria-hidden="true"><FolderOpened /></el-icon><span class="mobile-nav-label">{{ t('common.mobileDelivery') }}</span></RouterLink>
      <RouterLink class="mobile-nav-item" :class="{ active: mobileActive('/profile') }" :aria-current="ariaMobileCurrent('/profile')" :aria-label="t('common.mobileProfile')" :title="t('common.mobileProfile')" to="/profile"><el-icon aria-hidden="true"><UserFilled v-if="mobileActive('/profile')" /><User v-else /></el-icon><span class="mobile-nav-label">{{ t('common.mobileProfile') }}</span></RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.mobile-navigation-bar { display: none; }
.mobile-list-menu-trigger { display: none; }
.navigation-backdrop { position: fixed; inset: 0; z-index: 2000; visibility: hidden; opacity: 0; background: rgb(0 0 0 / 35%); pointer-events: none; transition: opacity 220ms var(--ease-spring), visibility 0s linear 220ms; }
.navigation-backdrop.drawer-visible { visibility: visible; opacity: var(--drawer-progress, 0); pointer-events: auto; transition: opacity 220ms var(--ease-spring); }
.navigation-backdrop.drawer-dragging { transition: none; }
.app-navigation { padding: 18px 12px max(12px, env(safe-area-inset-bottom)); }
.drawer-account-heading { display: flex; flex: 0 0 auto; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 4px 18px; }
.drawer-profile { display: flex; min-width: 0; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; }
.drawer-profile strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer-close { display: none; width: 44px; height: 44px; flex-shrink: 0; place-items: center; border: 0; border-radius: 50%; background: var(--surface-soft); color: var(--ink); font-size: 20px; cursor: pointer; }
.app-navigation > .brand-lockup { display: none; }
.desktop-nav { flex: 1 1 auto; margin-top: 0; }
.navigation-account { flex: 0 0 auto; margin-top: 8px; padding-top: 8px; }
.drawer-preferences { display: grid; flex: 0 0 auto; gap: 7px; }
.drawer-preferences-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.drawer-preferences :deep(.language-switcher) { width: 120px; }
.app-navigation.drawer-visible { z-index: 2001; inset: 0 auto 0 0; width: min(320px, 86vw); height: 100dvh; background: var(--surface); transform: translateX(calc((var(--drawer-progress, 0) - 1) * 100%)); transition: transform 220ms var(--ease-spring); }
.drawer-visible .desktop-nav, .drawer-visible .navigation-account { display: grid; }
.drawer-visible .drawer-close { display: grid; }
.drawer-dragging { transition: none !important; }
.standalone-navigation { visibility: hidden; transform: translateX(-100%); }
.standalone-navigation.drawer-visible { visibility: visible; }
.standalone-menu-trigger { position: fixed; z-index: 41; top: 14px; left: 12px; width: 44px; height: 44px; display: grid; place-items: center; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 12px; font-size: 22px; }
@media (max-width: 768px) {
  .mobile-list-menu-trigger { position: fixed; z-index: 41; top: calc(8px + env(safe-area-inset-top)); left: 12px; display: grid; width: 40px; height: 40px; place-items: center; padding: 0; border: 1px solid rgb(255 255 255 / 88%); border-radius: 50%; background: rgb(255 255 255 / 86%); color: var(--accent); box-shadow: 0 8px 22px rgb(76 85 148 / 12%), inset 0 1px 0 rgb(255 255 255 / 90%); cursor: pointer; font-size: 20px; }
  :root[data-theme='dark'] .mobile-list-menu-trigger { border-color: rgb(255 255 255 / 12%); background: rgb(23 25 37 / 88%); box-shadow: 0 10px 24px rgb(0 0 0 / 40%), inset 0 1px 0 rgb(255 255 255 / 12%); }
  .mobile-menu-bars { position: relative; z-index: 1; display: grid; width: 22px; align-content: center; gap: 4px; pointer-events: none; transition: transform var(--duration-fast) var(--ease-spring); }
  .mobile-menu-bars > span { display: block; width: 100%; height: 2px; border-radius: 999px; background: currentColor; }
  .mobile-list-menu-trigger:active .mobile-menu-bars { transform: scale(.92); }
  .mobile-list-menu-trigger:focus-visible { border-radius: 10px; outline: 2px solid var(--focus); outline-offset: 2px; }
  .mobile-list-menu-unread-dot { position: absolute; z-index: 1; top: 7px; right: 7px; width: 7px; height: 7px; border: 2px solid var(--surface); border-radius: 50%; background: var(--danger); }
  .mobile-navigation-bar { display: block; position: fixed; z-index: 40; inset: auto 0 0; padding: 0 0 env(safe-area-inset-bottom); border-top: 1px solid var(--line); background: var(--surface); }
  .app-navigation { inset: 0 auto 0 0; width: min(320px, 86vw); height: 100dvh; border-top: 0; border-right: 1px solid var(--line); background: var(--surface); transform: translateX(-100%); visibility: hidden; transition: transform 220ms var(--ease-spring), visibility 0s linear 220ms; }
  .app-navigation.drawer-visible { visibility: visible; transition: transform 220ms var(--ease-spring); }
  .app-navigation .desktop-nav { display: grid; }
  .app-navigation .navigation-account { display: grid; }
}
@media (prefers-reduced-transparency: reduce) {
  .mobile-navigation-bar { background: var(--surface) !important; -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }
}
@media (prefers-reduced-motion: reduce) { .app-navigation.drawer-visible { transition: none; } }
</style>
