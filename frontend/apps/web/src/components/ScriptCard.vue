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
  variant?: 'default' | 'project'
}>()
const { t } = useI18n({ useScope: 'global' })
const text = computed(() => scriptCardText(props.record?.data))
const title = computed(() => props.record?.file_name || props.fileName || t('scripts.image'))
const numberLabel = computed(() => String(props.number).padStart(2, '0'))
const hasText = computed(() => Boolean(text.value.note || text.value.anchors.length))
</script>

<template>
  <article class="script-card" :class="{ 'is-project': props.variant === 'project' }" :aria-label="t('scripts.cardLabel', { number: props.number })">
    <header class="script-card-meta">
      <span class="script-card-title" :title="title">{{ title }}</span>
      <span class="script-card-code">{{ t('scripts.scriptLabel', { number: numberLabel }) }}</span>
    </header>
    <div class="script-card-body">
      <div class="script-card-copy">
        <p class="script-card-number" aria-hidden="true">{{ numberLabel }}</p>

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
    </div>
  </article>
</template>

<style scoped>
/* 卡片采用参考图的衬线编号、文件标题栏、细分隔线和左文右图；右侧复用灵感图缩略图与锚点叠层。 */
.script-card {
  display: grid;
  min-width: 0;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: var(--radius-card);
  background: var(--surface);
  box-shadow: 0 1px 2px rgb(30 30 60 / 4%), 0 12px 32px rgb(80 82 130 / 7%);
  color: var(--ink);
  font-family: var(--font-editorial);
}
.script-card-meta {
  display: flex;
  min-width: 0;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 14px clamp(18px, 2.8vw, 28px) 12px;
  border-bottom: 1px solid var(--line);
  color: var(--ink-soft);
  font-size: 13px;
  line-height: 1.3;
}
.script-card-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.script-card-code { flex: 0 0 auto; color: var(--muted); font-size: 11px; letter-spacing: .02em; white-space: nowrap; }
.script-card-body {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr);
  gap: clamp(16px, 3vw, 32px);
  align-items: start;
  padding: clamp(18px, 2.4vw, 26px);
}
.script-card-copy { display: grid; min-width: 0; align-content: start; gap: 16px; }
.script-card-number {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-editorial);
  font-size: clamp(52px, 8vw, 74px);
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  letter-spacing: -.04em;
  line-height: .86;
}
.script-card-section { display: grid; gap: 8px; }
.script-card-section h3 {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-editorial);
  font-size: 17px;
  font-weight: 500;
  letter-spacing: 0;
}
.script-card-note {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--ink);
  font-size: 15px;
  line-height: 1.72;
  white-space: pre-line;
}
.script-card-anchors { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.script-card-anchors li { position: relative; display: grid; gap: 2px; padding-left: 16px; }
.script-card-anchors li::before {
  position: absolute;
  top: .62em;
  left: 0;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--ink-soft);
  content: '';
}
.script-card-anchors strong { color: var(--ink); font-size: 14px; font-weight: 600; }
.script-card-anchors span {
  overflow-wrap: anywhere;
  color: var(--ink-soft);
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-line;
}
.script-card-empty { margin: 0; color: var(--muted); font-size: 14px; }
.script-card-image { min-width: 0; }
.script-card.is-project .script-card-body { grid-template-columns: minmax(0, .36fr) minmax(0, .64fr); }
.script-card.is-project .script-card-number { font-size: clamp(46px, 6.4vw, 64px); }
.script-card-image-fallback {
  display: grid;
  width: 100%;
  aspect-ratio: 4 / 5;
  place-items: center;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--surface-muted);
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
@media (max-width: 560px) {
  .script-card { border-radius: 20px; }
  .script-card-meta { padding: 12px 14px 10px; font-size: 12px; }
  .script-card-code { font-size: 10px; }
  .script-card-body { grid-template-columns: minmax(0, 1fr) minmax(0, .86fr); gap: 12px; padding: 14px; }
  .script-card-copy { gap: 12px; }
  .script-card-number { font-size: 46px; }
  .script-card-section h3 { font-size: 15px; }
  .script-card-note, .script-card-anchors span { font-size: 13px; }
  .script-card.is-project .script-card-body { grid-template-columns: minmax(0, .38fr) minmax(0, .62fr); }
  .script-card.is-project .script-card-number { font-size: 40px; }
}
</style>
