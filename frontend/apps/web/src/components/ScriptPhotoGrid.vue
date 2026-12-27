<script setup lang="ts">
import { onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import ScriptPhotoTile from './ScriptPhotoTile.vue'
import type { ProjectScriptImage } from '../scripts/projectScriptData'

const { t } = useI18n({ useScope: 'global' })

const props = defineProps<{
  items: ProjectScriptImage[]
  projectId: string
  layout: 1 | 2 | 4
  overrideCompleted?: boolean
  showAnchors?: boolean
}>()
const emit = defineEmits<{
  activate: [index: number]
  toggle: [index: number]
}>()
let pendingTimer: number | undefined
let lastIndex = -1
let lastTapAt = 0

/** 点按打开预览，短时间内再次点同一张才切换完成，避免双击的第一下先弹出预览层。 */
function handleClick(index: number, event: MouseEvent): void {
  if (event.detail === 0) {
    emit('activate', index)
    return
  }
  const now = Date.now()
  if (lastIndex === index && now - lastTapAt < 320) {
    if (pendingTimer !== undefined) window.clearTimeout(pendingTimer)
    pendingTimer = undefined
    lastIndex = -1
    lastTapAt = 0
    emit('toggle', index)
    return
  }
  if (pendingTimer !== undefined) window.clearTimeout(pendingTimer)
  lastIndex = index
  lastTapAt = now
  pendingTimer = window.setTimeout(() => {
    pendingTimer = undefined
    lastIndex = -1
    lastTapAt = 0
    emit('activate', index)
  }, 300)
}

onBeforeUnmount(() => { if (pendingTimer !== undefined) window.clearTimeout(pendingTimer) })
</script>

<template>
  <section class="script-photo-grid" :class="`is-layout-${props.layout}`" :aria-label="t('scripts.photoGridLabel')">
    <div v-for="(item, index) in props.items" :key="`${item.nodePath.join('.')}:${index}`" class="script-photo-cell">
      <ScriptPhotoTile
        :item="item"
        :number="index + 1"
        :completed="Boolean(props.overrideCompleted || item.shotCompleted)"
        :project-id="props.projectId"
        :show-anchors="props.showAnchors && props.layout === 1"
        allow-double-tap-hint
        @click="handleClick(index, $event)"
      />
    </div>
  </section>
</template>

<style scoped>
.script-photo-grid { display: grid; gap: 10px; }
.script-photo-cell { min-width: 0; overflow: hidden; border-radius: 16px; }
.script-photo-grid.is-layout-1 { grid-template-columns: minmax(0, 1fr); }
.script-photo-cell { height: min(64dvh, 640px); }
.script-photo-grid.is-layout-2 { grid-template-columns: minmax(0, 1fr); }
.script-photo-grid.is-layout-2 .script-photo-cell { height: min(32dvh, 320px); }
.script-photo-grid.is-layout-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.script-photo-grid.is-layout-4 .script-photo-cell { height: min(25dvh, 260px); border-radius: 12px; }
.script-photo-grid.is-layout-4 :deep(.script-photo-tile) { border-radius: 12px; }
@media (max-width: 560px) {
  .script-photo-grid { gap: 8px; }
  .script-photo-grid.is-layout-1 .script-photo-cell { height: min(62dvh, 560px); }
  .script-photo-grid.is-layout-2 .script-photo-cell { height: min(30dvh, 280px); }
  .script-photo-grid.is-layout-4 .script-photo-cell { height: min(24dvh, 220px); }
  .script-photo-grid.is-layout-4 { gap: 6px; }
}
</style>
