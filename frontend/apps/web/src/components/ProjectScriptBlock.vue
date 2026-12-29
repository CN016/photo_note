<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@element-plus/icons-vue'
import InspirationThumbnail from './InspirationThumbnail.vue'
import ScriptAttachmentImage from './ScriptAttachmentImage.vue'
import InlineRichText from './InlineRichText.vue'
import { splitAnchorNote } from '../views/editorAnchorLayout'
import type { ProjectScriptImage } from '../scripts/projectScriptData'
import { blockHasText, blockNoteRichHtml, editableBlockAnchors } from '../projects/richText'

interface DisplayedBlockAnchor { rawIndex: number; id: string; note: string; title?: string; description?: string }

/** 策划脚本页中的一个图片块：左侧为可编辑文本与锚点，右侧（窄容器为上方）为图片。 */
const props = defineProps<{
  item: ProjectScriptImage
  number: number
  projectId: string
  editMode: boolean
  completed: boolean
  completionBusy?: boolean
}>()
const emit = defineEmits<{
  'open-image': []
  'toggle-completion': []
  'update-note': [html: string]
  'update-anchor': [rawIndex: number, note: string]
  'commit-text': []
}>()
const { t } = useI18n({ useScope: 'global' })
const record = computed(() => props.item.record)
const data = computed<Record<string, unknown>>(() => record.value?.data ?? {})
const numberLabel = computed(() => String(props.number).padStart(2, '0'))
const title = computed(() => record.value?.file_name || props.item.fileName || t('scripts.image'))
const noteHtml = computed(() => blockNoteRichHtml(data.value))
const anchors = computed(() => editableBlockAnchors(data.value))
const previewAnchors = computed(() => anchors.value.flatMap(anchor => {
  const { title: anchorTitle, description } = splitAnchorNote(anchor.note)
  return anchorTitle.trim() ? [{ ...anchor, title: anchorTitle, description }] : []
}))
/** 编辑态允许在空备注的图片块上直接输入，因此仅当没有灵感图记录时退化为只读。 */
const textEditable = computed(() => props.editMode && Boolean(record.value))
const displayedAnchors = computed<DisplayedBlockAnchor[]>(() => textEditable.value ? anchors.value : previewAnchors.value)
const imageActionLabel = computed(() => props.editMode && record.value
  ? t('projectPreview.openInspiration', { number: numberLabel.value, name: title.value })
  : t('scripts.photoPreviewLabel', { number: numberLabel.value, name: title.value }))
</script>

<template>
  <article class="project-script-block" :class="{ 'is-completed': props.completed }">
    <header class="project-script-block-meta">
      <span class="project-script-block-code">{{ t('scripts.scriptLabel', { number: numberLabel }) }}</span>
    </header>
    <div class="project-script-block-body">
      <div class="project-script-block-copy">
        <p class="project-script-block-number" aria-hidden="true">{{ numberLabel }}</p>
        <div class="project-script-block-note">
          <InlineRichText
            v-if="textEditable"
            :model-value="noteHtml"
            :placeholder="t('projectPreview.notePlaceholder')"
            :aria-label="t('projectPreview.noteEditorLabel', { number: numberLabel })"
            @update:model-value="emit('update-note', $event)"
            @blur="emit('commit-text')"
          />
          <div v-else-if="noteHtml" class="project-script-block-note-static" v-html="noteHtml"></div>
        </div>
        <section v-if="displayedAnchors.length" class="project-script-block-anchors">
          <h3>{{ t('scripts.anchors') }}</h3>
          <ul>
            <li v-for="anchor in displayedAnchors" :key="anchor.id">
              <span class="project-script-anchor-dot" aria-hidden="true" />
              <InlineRichText
                v-if="textEditable"
                :rich="false"
                :model-value="anchor.note"
                :placeholder="t('projectPreview.anchorPlaceholder')"
                :aria-label="t('projectPreview.anchorEditorLabel', { number: anchor.rawIndex + 1 })"
                @update:model-value="emit('update-anchor', anchor.rawIndex, $event)"
                @blur="emit('commit-text')"
              />
              <span v-else class="project-script-anchor-copy">
                <strong>{{ anchor.title }}</strong>
                <span v-if="anchor.description">{{ anchor.description }}</span>
              </span>
            </li>
          </ul>
        </section>
        <p v-if="!textEditable && !blockHasText(data)" class="project-script-block-empty">{{ t('scripts.noText') }}</p>
      </div>
      <div class="project-script-image">
        <button type="button" class="project-script-image-button" :aria-label="imageActionLabel" @click="emit('open-image')">
          <InspirationThumbnail v-if="record" :record="record" show-anchors fit="contain" />
          <ScriptAttachmentImage
            v-else-if="item.storekey"
            :project-id="props.projectId"
            :storekey="item.storekey"
            :label="title"
          />
          <span v-else class="project-script-image-fallback">{{ t('scripts.imageUnavailable') }}</span>
        </button>
        <button
          v-if="props.editMode"
          type="button"
          class="project-script-complete"
          :class="{ 'is-completed': props.completed }"
          data-pager-ignore
          :aria-pressed="props.completed"
          :aria-label="t(props.completed ? 'projectPreview.completionUndo' : 'projectPreview.completionDone', { number: numberLabel })"
          :disabled="props.completionBusy"
          @click.stop="emit('toggle-completion')"
        >
          <el-icon v-if="props.completed" aria-hidden="true"><Check /></el-icon>
        </button>
        <span
          v-else-if="props.completed"
          class="project-script-complete is-readonly is-completed"
          role="img"
          :aria-label="t('scripts.photoDone')"
        ><el-icon aria-hidden="true"><Check /></el-icon></span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.project-script-block {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: clamp(12px, 2.4cqw, 20px);
  background: var(--surface);
  box-shadow: 0 1px 2px rgb(30 30 60 / 4%), 0 10px 26px rgb(80 82 130 / 6%);
  color: var(--ink);
  font-family: var(--font-editorial);
}
.project-script-block-meta {
  display: flex;
  flex: 0 0 auto;
  min-width: 0;
  align-items: baseline;
  justify-content: flex-end;
  gap: clamp(6px, 2cqw, 16px);
  padding: clamp(4px, 1cqw, 7px) clamp(8px, 2.2cqw, 20px);
  border-bottom: 1px solid var(--line);
  color: var(--ink-soft);
  font-size: clamp(9px, 1.9cqw, 13px);
  line-height: 1.3;
}
.project-script-block-code { flex: 0 0 auto; color: var(--muted); font-size: clamp(8px, 1.5cqw, 11px); letter-spacing: .02em; white-space: nowrap; }
.project-script-block-body {
  display: grid;
  flex: 1 1 auto;
  min-height: 0;
  grid-template-columns: minmax(0, .36fr) minmax(0, .64fr);
  gap: clamp(8px, 2.4cqw, 24px);
  padding: clamp(8px, 2.2cqw, 22px);
}
.project-script-block-copy {
  display: grid;
  align-content: start;
  min-width: 0;
  min-height: 0;
  gap: clamp(4px, 1.1cqw, 11px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.project-script-block-number {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-editorial);
  font-size: clamp(24px, 6.2cqw, 54px);
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  letter-spacing: -.04em;
  line-height: .86;
}
.project-script-block-note { min-width: 0; color: var(--ink); font-size: clamp(11px, 2.4cqw, 14px); line-height: 1.6; }
.project-script-block-note-static { overflow-wrap: anywhere; white-space: pre-wrap; }
.project-script-block-note :deep(h2),
.project-script-block-note :deep(h3),
.project-script-block-note :deep(h4) { margin: .35em 0 .15em; font-family: var(--font-editorial); font-size: 1.15em; font-weight: 600; line-height: 1.3; }
.project-script-block-note :deep(p) { margin: 0 0 .3em; }
.project-script-block-note :deep(ul) { margin: .1em 0 .35em; padding-left: 1.15em; list-style: disc; }
.project-script-block-note :deep(ol) { margin: .1em 0 .35em; padding-left: 1.25em; list-style: decimal; }
.project-script-block-note :deep(li) { margin: .12em 0; }
.project-script-block-note :deep(.inline-rich-editor) { font-size: inherit; line-height: inherit; }
.project-script-block-anchors { display: grid; min-width: 0; gap: clamp(3px, .9cqw, 8px); }
.project-script-block-anchors h3 { margin: 0; color: var(--ink); font-family: var(--font-editorial); font-size: clamp(10px, 2cqw, 15px); font-weight: 500; line-height: 1.3; }
.project-script-block-anchors ul { display: grid; gap: clamp(3px, .9cqw, 8px); margin: 0; padding: 0; list-style: none; }
.project-script-block-anchors li { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 6px; color: var(--ink); font-size: clamp(10px, 2.1cqw, 13px); line-height: 1.5; }
.project-script-anchor-dot { width: 4px; height: 4px; margin-top: .65em; border-radius: 50%; background: var(--ink-soft); }
.project-script-anchor-copy { display: grid; min-width: 0; gap: 1px; }
.project-script-anchor-copy strong { font-weight: 600; overflow-wrap: anywhere; }
.project-script-anchor-copy span { color: var(--ink-soft); overflow-wrap: anywhere; white-space: pre-line; }
.project-script-block-empty { margin: 0; color: var(--muted); font-size: clamp(10px, 2.2cqw, 14px); line-height: 1.55; }
.project-script-image { position: relative; min-width: 0; min-height: 0; overflow: hidden; border-radius: clamp(8px, 2cqw, 16px); background: var(--surface-muted); }
/* 图片区域完全交给应用的指针手势处理，避免浏览器 pan-y 在竖向捏合/拖拽时提前取消指针事件。 */
.project-script-image-button { display: block; width: 100%; height: 100%; padding: 0; border: 0; overflow: hidden; background: transparent; cursor: pointer; touch-action: none; }
.project-script-image-button:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; border-radius: inherit; }
.project-script-image-button :deep(.thumbnail-frame) { width: 100%; height: 100%; aspect-ratio: auto; border-radius: inherit; }
.project-script-image-button :deep(.thumbnail-image) { object-fit: contain; }
.project-script-image-button :deep(.script-attachment-image) { width: 100%; height: 100%; aspect-ratio: auto; border: 0; border-radius: inherit; }
.project-script-image-button :deep(.script-attachment-image img) { object-fit: contain; }
.project-script-image-fallback { display: grid; width: 100%; height: 100%; place-items: center; padding: 8px; color: var(--muted); font-size: 12px; text-align: center; }
.project-script-complete {
  position: absolute;
  z-index: 4;
  top: 7px;
  right: 7px;
  display: grid;
  width: clamp(22px, 5.4cqw, 30px);
  height: clamp(22px, 5.4cqw, 30px);
  place-items: center;
  padding: 0;
  border: 2px solid rgb(255 255 255 / 92%);
  border-radius: 50%;
  background: rgb(20 24 40 / 38%);
  color: #fff;
  cursor: pointer;
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.project-script-complete.is-completed { background: var(--success); }
.project-script-complete.is-readonly { cursor: default; }
.project-script-complete:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.project-script-complete .el-icon { font-size: clamp(12px, 3cqw, 17px); }

/* 窄卡片（手机 2x2/3x3 与桌面 3x3）改为图片在上、文本在下，仍保持块内可滚动编辑。 */
@container (max-width: 240px) {
  .project-script-block-meta { padding: 2px 5px; font-size: clamp(6.5px, 5cqw, 9px); }
  .project-script-block-code { font-size: clamp(6px, 4.5cqw, 8px); }
  .project-script-block-body { display: flex; flex-direction: column; gap: 3px; padding: 4px; }
  .project-script-image { order: 1; flex: 1 1 0; min-height: 0; width: 100%; }
  .project-script-block-copy { order: 2; flex: 0 1 auto; max-height: 34%; gap: 2px; }
  .project-script-block-number { display: none; }
  .project-script-block-note { font-size: clamp(7px, 6cqw, 11px); line-height: 1.3; }
  .project-script-block-anchors h3 { font-size: clamp(6.5px, 5.4cqw, 10px); }
  .project-script-block-anchors li { font-size: clamp(6.5px, 5.4cqw, 10px); gap: 3px; }
  .project-script-block-empty { font-size: clamp(6.5px, 5.4cqw, 10px); }
}
</style>
