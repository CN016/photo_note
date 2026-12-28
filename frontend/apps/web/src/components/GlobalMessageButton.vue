<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { ChatDotRound } from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import { useAppShellStore } from '../stores/appShell'
import BrandMark from './BrandMark.vue'
import { navigationDrawer } from '../navigationDrawer'


const { t } = useI18n()
const route = useRoute()
const auth = useAuthStore()
const appShell = useAppShellStore()
const unreadCount = computed(() => appShell.unreadCount)
</script>

<template>
  <header v-if="auth.user && !route.meta.public && route.name !== 'project-editor'" class="global-message-bar" :inert="navigationDrawer.progress > 0">
    <RouterLink class="global-message-brand" to="/inspirations" :aria-label="t('common.inspirations')">
      <BrandMark size="small" /><strong>{{ t('common.brand') }}</strong>
    </RouterLink>
    <div class="global-message-actions">
      <div class="global-desktop-actions">
        <RouterLink class="global-message-link" to="/messages" :aria-label="t('common.messages')" :title="t('common.messages')">
          <el-icon aria-hidden="true"><ChatDotRound /></el-icon>
          <span v-if="unreadCount" class="global-message-count">{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
        </RouterLink>
      </div>
    </div>
  </header>
</template>

<style scoped>
.global-message-bar { display: none; }
.global-message-brand { display: none; }
.global-message-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; }
.global-desktop-actions { display: flex; align-items: center; gap: 8px; }
.global-mobile-menu { display: grid; gap: 4px; }
.global-mobile-menu-item { display: flex; min-height: 44px; align-items: center; gap: 10px; padding: 0 10px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--ink); cursor: pointer; font: inherit; font-size: 13px; text-align: left; text-decoration: none; }
.global-mobile-menu-item:hover { background: var(--surface-soft); }
.global-mobile-menu-item > span { flex: 1; }
.global-mobile-menu-item > b { display: grid; min-width: 20px; height: 20px; place-items: center; border-radius: 10px; background: var(--danger); color: var(--on-accent); font-size: 12px; }
.global-mobile-preferences { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 6px 0; border-top: 1px solid var(--line); }
.global-mobile-preferences :deep(.language-switcher) { width: 108px; }
.global-message-link { position: relative; display: grid; width: 40px; height: 40px; place-items: center; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: var(--surface); box-shadow: var(--soft-shadow); color: var(--ink-soft); cursor: pointer; font-size: 18px; text-decoration: none; }
.global-message-link:hover, .global-message-link:focus-visible { border-color: var(--accent); color: var(--accent-hover); }
.global-message-count { position: absolute; top: -5px; right: -6px; display: grid; min-width: 17px; height: 17px; place-items: center; padding: 0 4px; border: 2px solid var(--surface); border-radius: 99px; background: var(--danger); color: var(--on-accent); font-size: 12px; font-weight: 600; line-height: 1; }
@media (min-width: 769px) {
  .global-message-bar { position: fixed; z-index: 40; top: 0; right: 0; left: 226px; display: flex; height: 48px; align-items: center; justify-content: flex-end; padding: 0 16px; pointer-events: none; }
  .global-message-link { width: 36px; height: 36px; pointer-events: auto; }
}
@media (max-width: 768px) {
  /* 顶栏只保留工作台品牌链接和抽屉入口，语言与主题统一放在菜单固定底部。 */
  .global-message-bar { position: sticky; z-index: 40; top: 0; display: flex; min-height: 60px; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--surface); }
  .global-message-brand { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; gap: 8px; color: var(--ink); text-decoration: none; }
  .global-message-brand strong { overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
  .global-desktop-actions { display: none; }
  .global-message-link { width: 44px; height: 44px; border-radius: var(--radius-control); box-shadow: none; }
}
</style>
