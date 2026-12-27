<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@element-plus/icons-vue'
import InspirationThumbnail from './InspirationThumbnail.vue'
import ScriptAttachmentImage from './ScriptAttachmentImage.vue'
import type { ProjectScriptImage } from '../scripts/projectScriptData'

const props = defineProps<{
  item: ProjectScriptImage
  number: number
  completed: boolean
  projectId: string
  showAnchors?: boolean
  allowDoubleTapHint?: boolean
}>()
const { t } = useI18n({ useScope: 'global' })
const numberLabel = computed(() => String(props.number).padStart(2, '0'))
const imageName = computed(() => props.item.fileName || t('scripts.image'))
const tileLabel = computed(() => t('scripts.photoTileLabel', {
  number: numberLabel.value,
  name: imageName.value,
  status: t(props.completed ? 'scripts.photoDone' : 'scripts.photoNotDone'),
}))
</script>

<template>
  <button
    type="button"
    class="script-photo-tile"
    :class="{ 'is-completed': completed }"
    :aria-label="tileLabel"
    :aria-description="allowDoubleTapHint ? t('scripts.photoPreviewHint') : undefined"
    :title="allowDoubleTapHint ? t('scripts.photoPreviewHint') : imageName"
  >
    <span class="script-photo-media">
      <InspirationThumbnail v-if="item.record" :record="item.record" :show-anchors="showAnchors" />
      <ScriptAttachmentImage
        v-else-if="projectId && item.storekey"
        :project-id="projectId"
        :storekey="item.storekey"
        :label="imageName"
      />
      <span v-else class="script-photo-fallback">{{ t('scripts.imageUnavailable') }}</span>
    </span>
    <span class="script-photo-number" aria-hidden="true">{{ numberLabel }}</span>
    <span v-if="completed" class="script-photo-check" aria-hidden="true"><el-icon><Check /></el-icon></span>
  </button>
</template>

<style scoped>
.script-photo-tile {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 16px;
  background: var(--surface-muted);
  color: var(--ink);
  cursor: pointer;
  text-align: left;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.script-photo-tile:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
.script-photo-media { position: absolute; inset: 0; display: block; overflow: hidden; border-radius: inherit; }
.script-photo-media :deep(.thumbnail-frame),
.script-photo-media :deep(.script-attachment-image) {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  border: 0 !important;
  border-radius: inherit !important;
  background: var(--surface-muted) !important;
  box-shadow: none !important;
}
.script-photo-media :deep(.script-attachment-image) { margin: 0; display: grid; place-items: center; }
.script-photo-media :deep(.script-attachment-image img),
.script-photo-media :deep(.thumbnail-image) { width: 100%; height: 100%; object-fit: cover; }
.script-photo-fallback { display: grid; height: 100%; place-items: center; padding: 10px; color: var(--muted); font-size: 11px; text-align: center; }
.script-photo-number {
  position: absolute;
  z-index: 4;
  top: 8px;
  left: 8px;
  display: inline-flex;
  min-width: 28px;
  min-height: 24px;
  align-items: center;
  justify-content: center;
  padding: 0 7px;
  border: 1px solid rgb(255 255 255 / 28%);
  border-radius: 999px;
  background: rgb(18 18 24 / 50%);
  color: #fff;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1;
  backdrop-filter: blur(10px);
}
.script-photo-check {
  position: absolute;
  z-index: 4;
  top: 8px;
  right: 8px;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 2px solid rgb(255 255 255 / 92%);
  border-radius: 50%;
  background: var(--success);
  color: #fff;
  box-shadow: 0 4px 12px rgb(0 0 0 / 20%);
}
.script-photo-check .el-icon { font-size: 16px; }
</style>
