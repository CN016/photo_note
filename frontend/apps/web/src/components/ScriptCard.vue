<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { InspirationRecord } from '../api/types'
import InspirationThumbnail from './InspirationThumbnail.vue'
import ScriptAttachmentImage from './ScriptAttachmentImage.vue'
import { scriptCardText } from '../scripts/scriptText'

const props = defineProps<{
  number: number
  record?: InspirationRecord
  fileName?: string
  projectId?: string
  storekey?: string
}>()
const { t } = useI18n({ useScope: 'global' })
const text = computed(() => scriptCardText(props.record?.data))
const title = computed(() => props.record?.file_name || props.fileName || t('scripts.image'))
const numberLabel = computed(() => String(props.number).padStart(2, '0'))
const hasText = computed(() => Boolean(text.value.note || text.value.anchors.length))
</script>

<template>
  <article class="script-card" :aria-label="t('scripts.cardLabel', { number: props.number })">
    <div class="script-card-copy">
      <p class="script-card-number" aria-hidden="true">{{ numberLabel }}</p>
      <p class="script-card-file" :title="title">{{ title }}</p>

      <section v-if="text.note" class="script-card-section">
        <h3>{{ t('scripts.note') }}</h3>
        <p class="script-card-note">{{ text.note }}</p>
      </section>

      <section v-if="text.anchors.length" class="script-card-section">
        <h3>{{ t('scripts.anchors') }}</h3>
        <ul class="script-card-anchors">
          <li v-for="anchor in text.anchors" :key="anchor.id">
            <strong>{{ anchor.title }}</strong>
            <span v-if="anchor.description">{{ anchor.description }}</span>
          </li>
        </ul>
      </section>

      <p v-if="!hasText" class="script-card-empty">{{ t('scripts.noText') }}</p>
    </div>

    <div class="script-card-image">
      <InspirationThumbnail v-if="record" :record="record" show-anchors />
      <ScriptAttachmentImage
        v-else-if="projectId && storekey"
        :project-id="projectId"
        :storekey="storekey"
        :label="title"
      />
      <span v-else class="script-card-image-fallback">{{ t('scripts.imageUnavailable') }}</span>
    </div>
  </article>
</template>

<style scoped>
/* 卡片沿用全站表面令牌；右侧复用灵感图 4:5 缩略图，锚点坐标和标签由该组件原样保留。 */
.script-card {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr);
  gap: clamp(16px, 3vw, 32px);
  align-items: start;
  padding: clamp(16px, 2.4vw, 26px);
  border: 1px solid var(--line);
  border-radius: 24px;
  background: var(--surface);
  box-shadow: var(--soft-shadow);
}
.script-card-copy { display: grid; min-width: 0; align-content: start; gap: 14px; }
.script-card-number {
  margin: 0;
  color: var(--ink);
  font-size: clamp(40px, 7vw, 64px);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  letter-spacing: -.04em;
  line-height: .95;
}
.script-card-file {
  margin: 0;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.script-card-section { display: grid; gap: 6px; }
.script-card-section h3 {
  margin: 0;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .06em;
  text-transform: uppercase;
}
.script-card-note {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-line;
}
.script-card-anchors { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.script-card-anchors li { position: relative; display: grid; gap: 2px; padding-left: 14px; }
.script-card-anchors li::before {
  position: absolute;
  top: .55em;
  left: 0;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
  content: '';
}
.script-card-anchors strong { color: var(--ink); font-size: 13px; font-weight: 600; }
.script-card-anchors span {
  overflow-wrap: anywhere;
  color: var(--ink-soft);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-line;
}
.script-card-empty { margin: 0; color: var(--muted); font-size: 13px; }
.script-card-image { min-width: 0; }
.script-card-image-fallback {
  display: grid;
  width: 100%;
  aspect-ratio: 4 / 5;
  place-items: center;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface-muted);
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
@media (max-width: 560px) {
  .script-card { grid-template-columns: minmax(0, 1fr) minmax(0, .86fr); gap: 12px; padding: 14px; border-radius: 20px; }
  .script-card-copy { gap: 10px; }
  .script-card-number { font-size: 40px; }
  .script-card-section h3 { font-size: 11px; }
  .script-card-note, .script-card-anchors span { font-size: 13px; }
}
</style>
