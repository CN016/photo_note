import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  audioAttachmentContentType,
  chooseAudioRecordingMime,
  formatRecordingDuration,
  recordingFileName,
} from './audioRecording'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

function leafKeys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object'
    ? leafKeys(child as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])
}

describe('策划笔记编辑：文字、图片、录音与锚点', () => {
  it('录音按浏览器能力选择格式，并生成可读时长和安全附件名', () => {
    expect(chooseAudioRecordingMime(() => true)).toBe('audio/webm;codecs=opus')
    expect(chooseAudioRecordingMime(type => type === 'audio/webm')).toBe('audio/webm')
    expect(chooseAudioRecordingMime(type => type === 'audio/mp4')).toBe('audio/mp4')
    expect(chooseAudioRecordingMime(() => false)).toBe('')
    expect(audioAttachmentContentType('audio/webm;codecs=opus')).toBe('audio/webm')
    expect(audioAttachmentContentType('audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4')
    const date = new Date(2027, 0, 2, 3, 4, 5)
    expect(recordingFileName('audio/webm', date)).toBe('recording-20270102-030405.webm')
    expect(recordingFileName('audio/mp4', date)).toBe('recording-20270102-030405.m4a')
    expect(formatRecordingDuration(0)).toBe('0:00')
    expect(formatRecordingDuration(65_000)).toBe('1:05')
    expect(formatRecordingDuration(3_661_000)).toBe('1:01:01')
    expect(formatRecordingDuration(Number.NaN)).toBe('0:00')
  })

  it('项目卡片和新建项目进入脚本卡片编辑，笔记编辑与拍摄预览各有独立入口', () => {
    const router = source('../router.ts')
    const projects = source('../views/ProjectsPage.vue')
    const preview = source('../views/ProjectPreviewPage.vue')
    expect(router).toContain("path: '/projects/:id/edit', name: 'project-editor', component: () => import('./views/ProjectEditorPage.vue')")
    expect(projects).toContain('router.push(`/projects/${project.business_id}`)')
    expect(projects).toContain('router.push(`/projects/${record.business_id}`)')
    expect(projects).not.toContain(':to="`/projects/${record.business_id}/edit`"')
    expect(projects).toContain(':to="{ name: \'project-preview\', params: { id: record.business_id }, query: { mode: \'preview\' } }"')
    expect(preview).toContain("router.push({ name: 'project-editor', params: { id: projectID.value }, query: { from: 'preview' } })")
    expect(preview).toContain("query.mode = 'preview'")
  })

  it('脚本卡片把图片、备注和锚点放在同一个框里，拖拽换位移动整块', () => {
    const page = source('../views/ProjectPreviewPage.vue')
    const block = source('../components/ProjectScriptBlock.vue')
    const pager = source('../components/ProjectScriptPager.vue')
    expect(page).toContain('<ProjectScriptPager')
    expect(page).toContain(':edit-mode="editMode"')
    expect(page).toContain('@reorder="handleReorderImages"')
    expect(block).toContain('<article class="project-script-block"')
    expect(block).toContain('class="project-script-block-copy"')
    expect(block).toContain('class="project-script-image"')
    expect(block).toContain('<InspirationThumbnail v-if="record" :record="record" show-anchors fit="contain" />')
    expect(block).toContain("@update:model-value=\"emit('update-note', $event)\"")
    expect(block).toContain("@update:model-value=\"emit('update-anchor', anchor.rawIndex, $event)\"")
    expect(pager).toContain(':data-script-index="pageStart(page) + offset"')
    expect(pager).toContain("emit('reorder', from, to)")
    expect(page).toContain('swapProjectImageNodes')
  })

  it('笔记编辑提供录音入口，上传为受控附件后插入正文并支持播放', () => {
    const editor = source('../views/ProjectEditorPage.vue')
    const documentEditor = source('../projects/views/ProjectDocumentEditor.vue')
    const recorder = source('../projects/views/ProjectAudioRecorder.vue')
    const attachment = source('../projects/views/ProjectAttachmentNodeView.vue')
    const extensions = source('../projects/projectExtensions.ts')
    expect(documentEditor).toContain("recordAudio: []")
    expect(documentEditor).toContain("emit('recordAudio')")
    expect(documentEditor).toContain("t('projects.toolbar.recordAudio')")
    expect(documentEditor).toContain('<Microphone />')
    expect(documentEditor).toContain("import { EditorContent, useEditor } from '@tiptap/vue-3'")
    expect(documentEditor).toContain('<EditorContent :editor="editor"')
    expect(documentEditor).not.toContain('tiptap-vue-pro-element-plus')
    expect(editor).toContain('@record-audio="recorderOpen = true"')
    expect(editor).toContain('<ProjectAudioRecorder v-model="recorderOpen" :upload="insertRecording" />')
    expect(editor).toContain('const uploaded = await api.upload(recording.blob, recording.fileName)')
    expect(editor).toContain("type: 'projectAttachment'")
    expect(editor).toContain('durationMs: recording.durationMs')
    expect(editor).toContain('recordingUploading.value = true')
    expect(editor).toContain("import { NodeSelection } from '@tiptap/pm/state'")
    expect((editor.match(/collapseResourceSelection\(\)/g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(editor).toContain("if (selection instanceof NodeSelection) current.commands.setTextSelection(selection.to)")
    expect(editor.indexOf('<ProjectDocumentEditor')).toBeLessThan(editor.indexOf('<ProjectShootingFields'))
    expect(recorder).toContain('MediaRecorder')
    expect(recorder).toContain('navigator.mediaDevices.getUserMedia({ audio: true })')
    expect(recorder).toContain('const MAX_RECORDING_MINUTES = 10')
    expect(recorder).toContain('recorder.pause()')
    expect(recorder).toContain('recorder.resume()')
    expect(recorder).toContain('recorder.stop()')
    expect(recorder).toContain('instance.ondataavailable')
    expect(recorder).toContain('saved = await props.upload(pending)')
    expect(recorder).toContain('errorKey.value = failureFor(cause)')
    expect(recorder).toContain("? 'permissionDenied' : 'failed'")
    expect(recorder).toContain("t('projects.audioRecorder.retrySave')")
    expect(recorder).toContain('teardown()')
    expect(attachment).toContain("const isAudio = computed(() => mediaType.value.startsWith('audio/'))")
    expect(attachment).toContain('<audio :src="url" controls preload="metadata"')
    expect(attachment).toContain('formatRecordingDuration')
    expect(attachment).toContain('new Blob([blob], { type: mediaType.value })')
    expect(extensions).toContain('durationMs: { default: 0 }')
  })

  it('图片可打开锚点标注，直接点图落点并保存到灵感图锚点数据', () => {
    const node = source('../projects/views/InspirationImageNodeView.vue')
    const dialog = source('../projects/views/ProjectImageAnchorDialog.vue')
    const movement = source('../projects/resourceMovement.ts')
    expect(node).toContain('<InspirationThumbnail v-if="record" :record="record" show-anchors fit="contain" />')
    expect(node).toContain('<ProjectImageAnchorDialog v-model="anchorEditorOpen" :inspiration-id="inspirationID" @updated="applyAnchorRecord" />')
    expect(node).toContain('@click.stop="anchorEditorOpen = true"')
    expect(node).toContain('<Aim />')
    expect(dialog).toContain('const item = await api.inspiration(props.inspirationId)')
    expect(dialog).toContain('const doc = parseEditorDocument(item.data)')
    expect(dialog).toContain('renderDocumentPreview(decoded, doc)')
    expect(dialog).toContain('const source = viewToSource(point, doc)')
    expect(dialog).toContain('anchorToView(anchor, doc)')
    expect(dialog).toContain('await api.updateInspiration(current.business_id, { ...current.data, anchors })')
    expect(dialog).toContain('await persist(anchors)')
    expect(dialog).toContain('@click.stop="editAnchor(anchor)"')
    expect(dialog).toContain('@click="deleteDraft"')
    expect(movement).toContain("closest('button,input,video,audio,.resource-controls,.resource-resize-handle')")
  })

  it('新插入的图片默认采用小图布局，录音文案中英文完整', () => {
    const editor = source('../views/ProjectEditorPage.vue')
    expect((editor.match(/width: 100 \/ 3, layout: 'small'/g) ?? []).length).toBe(2)
    const zh = JSON.parse(source('../i18n/projects.zh-CN.json')) as Record<string, unknown>
    const en = JSON.parse(source('../i18n/projects.en-US.json')) as Record<string, unknown>
    expect(leafKeys(en.audioRecorder as Record<string, unknown>).sort()).toEqual(leafKeys(zh.audioRecorder as Record<string, unknown>).sort())
    for (const key of ['title', 'hint', 'recording', 'paused', 'finish', 'permissionDenied', 'unsupported', 'uploadFailed', 'saved']) {
      expect((zh.audioRecorder as Record<string, string>)[key]).toBeTruthy()
      expect((en.audioRecorder as Record<string, string>)[key]).toBeTruthy()
    }
    expect((zh.toolbar as Record<string, string>).recordAudio).toBe('录音')
    expect((en.toolbar as Record<string, string>).recordAudio).toBe('Record audio')
  })
})
