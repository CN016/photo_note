<script setup lang="ts">
import { registerMenu } from '../../context-menu/menu'
import { openProjectMenu } from '../contextMenu'
import ContentZoom from '../../components/ContentZoom.vue'
import { computed, markRaw, watch, onMounted, onBeforeUnmount, provide, ref } from 'vue'
import { Extension, getSchema, type Editor } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { Plugin } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { BackgroundColor, TextStyle } from '@tiptap/extension-text-style'
import Color from '@tiptap/extension-color'
import Highlight from '@tiptap/extension-highlight'
import TextAlign from '@tiptap/extension-text-align'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Table } from '@tiptap/extension-table'
import { TableRow } from '@tiptap/extension-table-row'
import { TableHeader } from '@tiptap/extension-table-header'
import { TableCell } from '@tiptap/extension-table-cell'
import Placeholder from '@tiptap/extension-placeholder'
import { Microphone, Paperclip, Picture, UploadFilled } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import { isDocumentCompatible } from '../documentCompatibility'
import { FontSize, InspirationImage, ProjectAttachment } from '../projectExtensions'
import ProjectImageViewer from './ProjectImageViewer.vue'
import { projectReadContext } from '../projectReadContext'
import { ProjectUploadPlaceholders } from '../uploadPlaceholders'

/** 项目正文适配层：Tiptap 负责编辑交互，资源上传和持久化始终交回业务页面。 */
const props = defineProps<{ document: Record<string, unknown>; readOnly: boolean }>()
const emit = defineEmits<{ ready: [editor: Editor]; incompatible: []; change: []; insertInspiration: []; uploadAttachment: []; uploadMedia: []; recordAudio: []; pasteFiles: [files: File[]] }>()
const { t } = useI18n({ useScope: 'global' })
const root = ref<HTMLElement>()
let disposeMenu: (() => void) | undefined

const viewerPosition = ref<number | null>(null)
// 节点视图通过注入打开同一策划的图片浏览器，位置区分重复引用的图片。
provide(projectReadContext, { readOnly: computed(() => props.readOnly), openImage: position => { viewerPosition.value = position } })

// 只注册 V1 正文已经支持的节点；覆盖组件默认集合，禁止绕过私有资源接口插入 image/file URL。
const extensions = markRaw([
  StarterKit.configure({ link: { openOnClick: false } }),
  TextStyle, Color, BackgroundColor, Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TaskList, TaskItem.configure({ nested: true, a11y: { checkboxLabel: node => node.textContent || t('projects.toolbar.taskList') } }),
  Table.configure({ resizable: true }), TableRow, TableHeader, TableCell,
  Placeholder.configure({ placeholder: () => t('projects.editorPlaceholder') }),
  FontSize, InspirationImage, ProjectAttachment, ProjectUploadPlaceholders,
  Extension.create({
    name: 'projectEditorBridge',
    addProseMirrorPlugins() {
      return [new Plugin({ props: { handlePaste: (_view, event) => {
        // 只接管剪贴板真实文件，文本和编辑器内部内容继续走原生粘贴管线。
        if (props.readOnly) return false
        const files = Array.from(event.clipboardData?.files ?? [])
        if (!files.length) return false
        emit('pasteFiles', files)
        return true
      } } })]
    },
  }),
])

/** 未知节点或属性不能被编辑器静默删掉；阻止挂载与保存，保留服务端原文。 */
const schema = getSchema(extensions)
const compatible = computed(() => isDocumentCompatible(props.document, schema))
const editor = useEditor({
  content: props.document,
  editable: !props.readOnly,
  extensions,
  onCreate: ({ editor: instance }) => emit('ready', instance),
  onUpdate: () => { if (compatible.value) emit('change') },
})
/** 文本格式按钮只发送已有节点和标记命令，不引入任意 HTML。 */
const formatActions: { key: string; label: string; run: (instance: Editor) => void; active?: (instance: Editor) => boolean }[] = [
  { key: 'undo', label: 'undo', run: instance => instance.chain().focus().undo().run() },
  { key: 'redo', label: 'redo', run: instance => instance.chain().focus().redo().run() },
  { key: 'paragraph', label: 'paragraph', run: instance => instance.chain().focus().setParagraph().run(), active: instance => instance.isActive('paragraph') },
  { key: 'heading', label: 'heading', run: instance => instance.chain().focus().toggleHeading({ level: 2 }).run(), active: instance => instance.isActive('heading', { level: 2 }) },
  { key: 'bold', label: 'bold', run: instance => instance.chain().focus().toggleBold().run(), active: instance => instance.isActive('bold') },
  { key: 'italic', label: 'italic', run: instance => instance.chain().focus().toggleItalic().run(), active: instance => instance.isActive('italic') },
  { key: 'strike', label: 'strike', run: instance => instance.chain().focus().toggleStrike().run(), active: instance => instance.isActive('strike') },
  { key: 'bulletList', label: 'bulletList', run: instance => instance.chain().focus().toggleBulletList().run(), active: instance => instance.isActive('bulletList') },
  { key: 'orderedList', label: 'orderedList', run: instance => instance.chain().focus().toggleOrderedList().run(), active: instance => instance.isActive('orderedList') },
  { key: 'taskList', label: 'taskList', run: instance => instance.chain().focus().toggleTaskList().run(), active: instance => instance.isActive('taskList') },
  { key: 'blockquote', label: 'blockquote', run: instance => instance.chain().focus().toggleBlockquote().run(), active: instance => instance.isActive('blockquote') },
]
function runFormat(action: typeof formatActions[number]): void { if (editor.value && !props.readOnly) action.run(editor.value) }
function isActionActive(action: typeof formatActions[number]): boolean {
  return Boolean(editor.value && action.active?.(editor.value))
}

watch(compatible, valid => { if (!valid) emit('incompatible') }, { immediate: true })
watch(() => props.readOnly, value => { editor.value?.setEditable(!value) })

/** 可视视口收缩时让底部工具栏跟随键盘，并把正在输入的光标滚到工具栏上方。 */
let viewportFrame = 0
function updateViewport() {
  cancelAnimationFrame(viewportFrame)
  viewportFrame = requestAnimationFrame(() => {
    const viewport = window.visualViewport
    const bottom = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
    document.documentElement.style.setProperty('--project-keyboard-bottom', `${bottom}px`)
    if (!editor.value?.isFocused || !window.matchMedia('(max-width: 768px)').matches) return
    const rect = editor.value.view.coordsAtPos(editor.value.state.selection.head)
    const top = (viewport?.offsetTop ?? 0) + 20
    const limit = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 90
    if (rect.bottom > limit) window.scrollBy(0, rect.bottom - limit)
    else if (rect.top < top) window.scrollBy(0, rect.top - top)
  })
}
onMounted(() => {
  if (root.value) disposeMenu = registerMenu(root.value, event => {
    if (!editor.value || !compatible.value || !(event.target as Element).closest('.ProseMirror')) return false
    if ((event.target as Element).closest('.project-upload-placeholder')) return false
    openProjectMenu(editor.value, event, props.readOnly,
      kind => kind === 'inspiration' ? emit('insertInspiration') : kind === 'media' ? emit('uploadMedia') : emit('uploadAttachment'),
      files => emit('pasteFiles', files))
    return true
  })
  window.visualViewport?.addEventListener('resize', updateViewport)
  window.visualViewport?.addEventListener('scroll', updateViewport)
  window.addEventListener('resize', updateViewport)
})
watch(editor, (value, previous) => {
  previous?.off('selectionUpdate', updateViewport)
  value?.on('selectionUpdate', updateViewport)
  value?.on('focus', updateViewport)
})
onBeforeUnmount(() => {
  disposeMenu?.()
  cancelAnimationFrame(viewportFrame)
  window.visualViewport?.removeEventListener('resize', updateViewport)
  window.visualViewport?.removeEventListener('scroll', updateViewport)
  window.removeEventListener('resize', updateViewport)
  editor.value?.off('selectionUpdate', updateViewport)
  editor.value?.off('focus', updateViewport)
  document.documentElement.style.removeProperty('--project-keyboard-bottom')
})
</script>

<template>
  <ContentZoom enabled selector=".project-note-content"><div ref="root" class="project-document-editor" :class="{ 'is-readonly': props.readOnly }">
    <el-alert v-if="!compatible" :title="t('projects.documentIncompatible')" type="error" :closable="false" />
    <div v-else class="project-note-shell">
      <div v-if="!props.readOnly" class="project-note-toolbar" role="toolbar" :aria-label="t('projects.toolbar.paragraph')">
        <el-tooltip :content="t('projects.toolbar.recordAudio')"><el-button text :aria-label="t('projects.toolbar.recordAudio')" @click="emit('recordAudio')"><el-icon><Microphone /></el-icon></el-button></el-tooltip>
        <el-tooltip :content="t('projects.toolbar.uploadMedia')"><el-button text :aria-label="t('projects.toolbar.uploadMedia')" @click="emit('uploadMedia')"><el-icon><UploadFilled /></el-icon></el-button></el-tooltip>
        <el-tooltip :content="t('projects.toolbar.insertInspiration')"><el-button text :aria-label="t('projects.toolbar.insertInspiration')" @click="emit('insertInspiration')"><el-icon><Picture /></el-icon></el-button></el-tooltip>
        <el-tooltip :content="t('projects.toolbar.uploadAttachment')"><el-button text :aria-label="t('projects.toolbar.uploadAttachment')" @click="emit('uploadAttachment')"><el-icon><Paperclip /></el-icon></el-button></el-tooltip>
        <span class="project-note-toolbar-divider" aria-hidden="true" />
        <el-button v-for="action in formatActions" :key="action.key" text size="small" :aria-label="t(`projects.toolbar.${action.label}`)" :aria-pressed="action.active ? isActionActive(action) : undefined" :class="{ 'is-active': isActionActive(action) }" @click="runFormat(action)">{{ t(`projects.toolbar.${action.label}`) }}</el-button>
      </div>
      <EditorContent :editor="editor" class="project-note-content" />
    </div>
    <ProjectImageViewer v-if="editor && viewerPosition !== null" :editor="editor" :position="viewerPosition" @close="viewerPosition = null" />
  </div></ContentZoom>
</template>

<style scoped>
/* 上传装饰不进入文档：图片区、状态和操作始终显示在粘贴位置。 */
.project-document-editor :deep(.project-upload-placeholder) { display: flex; align-items: center; gap: 12px; width: min(100%, 520px); margin: 12px 0; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--surface-muted); }
.project-document-editor :deep(.project-upload-placeholder img) { width: 64px; height: 64px; flex: 0 0 64px; object-fit: cover; border-radius: 5px; }
.project-document-editor :deep(.project-upload-content) { display: grid; flex: 1; min-width: 0; gap: 8px; }
.project-document-editor :deep(.project-upload-name) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.project-document-editor :deep(.project-upload-status) { font-size: 12px; color: var(--muted); }
.project-document-editor :deep(.project-upload-progress) { width: 100%; accent-color: var(--accent); }
.project-document-editor :deep(.project-upload-actions) { display: flex; gap: 8px; }
.project-document-editor :deep(.project-upload-actions button) { padding: 4px 12px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--surface); color: var(--ink); cursor: pointer; }
.project-document-editor { position: relative; }
.project-note-shell { overflow: hidden; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--surface); }
.project-note-toolbar { position: sticky; top: 0; z-index: 8; display: flex; align-items: center; gap: 2px; overflow-x: auto; min-height: 44px; padding: 4px 8px; border-bottom: 1px solid var(--line); background: var(--surface); scrollbar-width: thin; }
.project-note-toolbar :deep(.el-button) { flex: 0 0 auto; min-height: 32px; margin: 0; padding: 0 8px; border-radius: 8px; color: var(--ink-soft); font-size: 12px; }
.project-note-toolbar :deep(.el-button.is-active) { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.project-note-toolbar-divider { width: 1px; height: 20px; flex: 0 0 1px; margin: 0 4px; background: var(--line); }
.project-note-content :deep(.ProseMirror) { min-height: 320px; padding: 24px clamp(18px, 4vw, 48px) 64px; color: var(--ink); font-size: 15px; line-height: 1.75; outline: none; font-synthesis: style weight; overflow-wrap: anywhere; }
.project-note-content :deep(.ProseMirror > *:first-child) { margin-top: 0; }
.project-note-content :deep(.ProseMirror p) { margin: 0 0 10px; }
.project-note-content :deep(.ProseMirror h1), .project-note-content :deep(.ProseMirror h2), .project-note-content :deep(.ProseMirror h3) { margin: 18px 0 8px; line-height: 1.35; font-weight: 600; }
.project-note-content :deep(.ProseMirror h1) { font-size: 24px; }
.project-note-content :deep(.ProseMirror h2) { font-size: 20px; }
.project-note-content :deep(.ProseMirror h3) { font-size: 17px; }
.project-note-content :deep(.ProseMirror ul), .project-note-content :deep(.ProseMirror ol) { margin: 0 0 10px; padding-left: 1.4em; }
.project-note-content :deep(.ProseMirror blockquote) { margin: 10px 0; padding: 6px 12px; border-left: 3px solid var(--accent); color: var(--ink-soft); background: var(--surface-muted); }
.project-note-content :deep(.ProseMirror code) { padding: 1px 4px; border-radius: 4px; background: var(--surface-muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .9em; }
.project-note-content :deep(.ProseMirror pre) { overflow-x: auto; padding: 12px; border-radius: 10px; background: var(--surface-muted); }
.project-note-content :deep(.ProseMirror pre code) { padding: 0; background: transparent; }
.project-note-content :deep(.ProseMirror hr) { margin: 18px 0; border: 0; border-top: 1px solid var(--line); }
.project-note-content :deep(.ProseMirror table) { width: 100%; border-collapse: collapse; margin: 12px 0; }
.project-note-content :deep(.ProseMirror th), .project-note-content :deep(.ProseMirror td) { padding: 6px 8px; border: 1px solid var(--line); text-align: left; }
.project-note-content :deep(.ProseMirror th) { background: var(--surface-muted); }
.project-note-content :deep(.ProseMirror ul[data-type=taskList]) { padding-left: 0; list-style: none; }
.project-note-content :deep(.ProseMirror ul[data-type=taskList] li) { display: flex; align-items: flex-start; gap: 8px; }
.project-note-content :deep(.ProseMirror ul[data-type=taskList] li > label) { display: inline-flex; margin-top: .35em; }
.project-note-content :deep(.ProseMirror ul[data-type=taskList] li > div) { flex: 1; min-width: 0; }
.project-note-content :deep(.ProseMirror ul[data-type=taskList] li > label > input[type=checkbox]) { width: 16px; height: 16px; opacity: 1; accent-color: var(--accent); }
.project-note-content :deep(.ProseMirror p.is-editor-empty:first-child::before) { height: 0; float: left; color: var(--muted); content: attr(data-placeholder); pointer-events: none; }
.project-note-content :deep(.ProseMirror a) { color: var(--accent); text-decoration: underline; }
/* 节点宽度包含左右间距，缩小后自然并排，剩余宽度不足时自动换行。 */
.project-note-content :deep(.project-resource-node) { display: inline-block; vertical-align: top; }
/* 角落手柄独立于拖动排序，使用组件库图标与足够的触控面积；实时缩放关闭宽度过渡。 */
.project-note-content :deep(.project-resource-node.is-corner-resizing) { transition: none; }
.project-note-content :deep(.resource-resize-handle) { position: absolute; right: -8px; bottom: -8px; z-index: 6; display: grid; width: 26px; height: 26px; place-items: center; padding: 2px; border: 1px solid var(--accent); border-radius: 6px; background: var(--surface); color: var(--accent); cursor: nwse-resize; touch-action: none; }
.project-note-content :deep(.resource-resize-handle:focus-visible) { outline: 3px solid var(--focus); outline-offset: 2px; }
@media (pointer: coarse) { .project-note-content :deep(.resource-resize-handle) { width: 44px; height: 44px; right: -12px; bottom: -12px; } }
@media (max-width: 768px) {
  .project-note-shell { border-radius: var(--radius-card); }
  .project-note-content :deep(.ProseMirror) { min-height: 240px; padding: 18px 14px 130px; }
  /* 横向滚动保留全部格式按钮，录音/图片/附件入口与正文同屏可达。 */
  .project-note-toolbar { position: fixed; inset: auto 0 var(--project-keyboard-bottom, 0px); z-index: 30; max-width: 100vw; flex-wrap: nowrap; border-top: 1px solid var(--line); border-bottom: 0; border-radius: 12px 12px 0 0; padding: 4px 8px calc(4px + env(safe-area-inset-bottom)); }
  .project-note-toolbar :deep(.el-button) { min-width: 44px; min-height: 44px; }
}
/* 拖动镜像和落点挂到 body，避免编辑器 DOM 重绘/滚动遮挡反馈。 */
:global(.project-resource-drag-ghost) { position: fixed; z-index: 2000; pointer-events: none; opacity: .7; border: 2px solid var(--accent); border-radius: 8px; background: var(--surface); box-shadow: var(--shadow); }
:global(.project-resource-drag-ghost img) { display: block; max-width: 100%; max-height: 150px; object-fit: contain; }
:global(.project-resource-drop-indicator) { position: fixed; z-index: 2001; pointer-events: none; background: var(--accent); color: var(--accent); font-size: 12px; font-weight: 600; white-space: nowrap; text-indent: 8px; line-height: 24px; }
</style>
