<script setup lang="ts">
import { ArrowRight, FolderOpened, PictureFilled } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import ContentZoom from '../components/ContentZoom.vue'

const { t } = useI18n()
</script>

<template>
  <div class="workspace-page delivery-hub-page">
    <ContentZoom>
      <main id="main-content" class="messages-main delivery-hub-main">
        <header class="messages-heading delivery-hub-heading">
          <div>
            <h1>{{ t('deliveryHub.title') }}</h1>
            <p>{{ t('deliveryHub.subtitle') }}</p>
          </div>
        </header>

        <!-- 交付汇总页只负责两个入口：作品集沿用 /portfolios，选片项目沿用原交付工作区（/delivery/tasks）。 -->
        <nav class="delivery-hub-grid" :aria-label="t('deliveryHub.title')">
          <RouterLink class="delivery-hub-card" to="/portfolios">
            <span class="delivery-hub-icon" aria-hidden="true"><el-icon><PictureFilled /></el-icon></span>
            <span class="delivery-hub-copy">
              <strong>{{ t('deliveryHub.portfolios') }}</strong>
              <small>{{ t('deliveryHub.portfoliosDescription') }}</small>
            </span>
            <el-icon class="delivery-hub-arrow" aria-hidden="true"><ArrowRight /></el-icon>
          </RouterLink>
          <RouterLink class="delivery-hub-card" to="/delivery/tasks">
            <span class="delivery-hub-icon" aria-hidden="true"><el-icon><FolderOpened /></el-icon></span>
            <span class="delivery-hub-copy">
              <strong>{{ t('deliveryHub.selectionProjects') }}</strong>
              <small>{{ t('deliveryHub.selectionProjectsDescription') }}</small>
            </span>
            <el-icon class="delivery-hub-arrow" aria-hidden="true"><ArrowRight /></el-icon>
          </RouterLink>
        </nav>
      </main>
    </ContentZoom>
  </div>
</template>

<style scoped>
.delivery-hub-main { max-width: 960px; }
.delivery-hub-heading { margin-bottom: 24px; }
.delivery-hub-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.delivery-hub-card {
  display: flex;
  min-width: 0;
  min-height: 112px;
  align-items: center;
  gap: 14px;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--surface);
  box-shadow: var(--soft-shadow);
  color: var(--ink);
  text-decoration: none;
  transition: transform .18s var(--ease-spring, ease), border-color .18s ease, box-shadow .18s ease;
}
.delivery-hub-card:hover,
.delivery-hub-card:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 30%, var(--line));
  box-shadow: var(--shadow);
  outline: none;
  transform: translateY(-2px);
}
.delivery-hub-card:active { transform: scale(.985); }
.delivery-hub-card:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.delivery-hub-icon {
  display: grid;
  width: 48px;
  height: 48px;
  flex: 0 0 48px;
  place-items: center;
  border-radius: 16px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 24px;
}
.delivery-hub-copy { display: grid; min-width: 0; flex: 1; gap: 5px; }
.delivery-hub-copy strong { color: var(--ink); font-size: 17px; font-weight: 650; line-height: 1.25; }
.delivery-hub-copy small { color: var(--muted); font-size: 12px; line-height: 1.5; }
.delivery-hub-arrow { flex: 0 0 auto; color: var(--muted); font-size: 16px; }
@media (max-width: 768px) {
  .delivery-hub-main { padding-bottom: calc(112px + env(safe-area-inset-bottom)); }
  .delivery-hub-grid { grid-template-columns: 1fr; gap: 10px; }
  .delivery-hub-card { min-height: 74px; gap: 12px; padding: 12px 14px; border-radius: 18px; }
  .delivery-hub-icon { width: 38px; height: 38px; flex-basis: 38px; border-radius: 12px; font-size: 20px; }
  .delivery-hub-copy { gap: 3px; }
  .delivery-hub-copy strong { font-size: 14.5px; }
  .delivery-hub-copy small { font-size: 11.5px; line-height: 1.45; }
  .delivery-hub-arrow { font-size: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .delivery-hub-card { transition: none; }
}
</style>
