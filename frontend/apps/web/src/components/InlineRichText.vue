<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { plainTextToRichHtml, richHtmlToPlainText, sanitizeRichHtml } from '../projects/richText'

/**
 * 策划图片块使用的无边框行内编辑器。
 * rich=true 时保存白名单 HTML，rich=false 时保存纯文本；两种模式均支持多行与直接点按编辑，
 * 输入时只向外发送值，不重写正在编辑的 DOM，避免光标跳动。
 */
const props = withDefaults(defineProps<{
  modelValue: string
  rich?: boolean
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
}>(), { rich: true, placeholder: '', ariaLabel: '', disabled: false })
const emit = defineEmits<{
  'update:modelValue': [value: string]
  blur: []
  focus: []
}>()
const root = ref<HTMLElement | null>(null)
const focused = ref(false)
const hasContent = ref(false)
let lastEmitted: string | null = null

const renderedValue = computed(() => props.rich ? sanitizeRichHtml(props.modelValue) : plainTextToRichHtml(props.modelValue))

function currentPlainText(): string {
  return richHtmlToPlainText(root.value?.innerHTML ?? '')
}

function refreshContentState(): void {
  hasContent.value = Boolean(currentPlainText().trim())
}

/** 只向父级发送清洗后的值；富文本模式仍以 HTML 保存格式，以便卡片与画布一致渲染。 */
function emitCurrentValue(): void {
  const html = root.value?.innerHTML ?? ''
  const plain = richHtmlToPlainText(html)
  hasContent.value = Boolean(plain.trim())
  const next = props.rich ? sanitizeRichHtml(html) : plain
  lastEmitted = next
  emit('update:modelValue', next)
}

function onInput(): void {
  emitCurrentValue()
}

/** 失焦时规整 DOM，并通知父级立即补交保存。 */
function onBlur(): void {
  focused.value = false
  const next = props.rich ? sanitizeRichHtml(root.value?.innerHTML ?? '') : currentPlainText()
  if (lastEmitted !== next || (props.rich && root.value?.innerHTML !== next)) {
    lastEmitted = next
    emit('update:modelValue', next)
  }
  if (root.value) root.value.innerHTML = props.rich ? next : plainTextToRichHtml(next)
  refreshContentState()
  emit('blur')
}

function onFocus(): void {
  focused.value = true
  emit('focus')
}

/** 粘贴只取纯文本，防止把外部富文本样式或不可信标记写进策划。 */
function onPaste(event: ClipboardEvent): void {
  if (props.disabled) return
  event.preventDefault()
  const text = event.clipboardData?.getData('text/plain') ?? ''
  const selection = window.getSelection()
  if (!selection || !selection.rangeCount) return
  const range = selection.getRangeAt(0)
  range.deleteContents()
  range.insertNode(document.createTextNode(text))
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
  emitCurrentValue()
}

/** 普通文本模式不允许浏览器把快捷键变成粗体等格式，避免与预览渲染不一致。 */
function onKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  if (!props.rich && (event.ctrlKey || event.metaKey) && ['b', 'i', 'u'].includes(event.key.toLowerCase())) {
    event.preventDefault()
  }
}

function writeExternalValue(value: string): void {
  lastEmitted = value
  if (root.value) root.value.innerHTML = props.rich ? sanitizeRichHtml(value) : plainTextToRichHtml(value)
  refreshContentState()
}

watch(() => props.modelValue, value => {
  const next = value ?? ''
  if (next === lastEmitted) return
  const current = props.rich ? sanitizeRichHtml(root.value?.innerHTML ?? '') : currentPlainText()
  if (next === current) {
    lastEmitted = next
    return
  }
  writeExternalValue(next)
})

watch(() => [props.rich, props.disabled], () => {
  writeExternalValue(props.modelValue ?? '')
})

onMounted(() => {
  if (root.value) root.value.innerHTML = renderedValue.value
  refreshContentState()
})
</script>

<template>
  <div class="inline-rich-wrap">
    <div
      ref="root"
      class="inline-rich-editor"
      :class="{ 'is-plain': !props.rich, 'is-disabled': props.disabled }"
      :contenteditable="props.disabled ? 'false' : 'true'"
      role="textbox"
      aria-multiline="true"
      :aria-label="props.ariaLabel || undefined"
      :aria-disabled="props.disabled ? 'true' : undefined"
      spellcheck="false"
      @input="onInput"
      @blur="onBlur"
      @focus="onFocus"
      @paste="onPaste"
      @keydown="onKeydown"
    ></div>
    <span v-if="!hasContent && props.placeholder" class="inline-rich-placeholder" aria-hidden="true">{{ props.placeholder }}</span>
  </div>
</template>

<style scoped>
.inline-rich-wrap { position: relative; min-width: 0; }
.inline-rich-editor {
  width: 100%;
  min-height: 1.4em;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  cursor: text;
}
.inline-rich-editor.is-disabled { cursor: default; opacity: .72; }
.inline-rich-placeholder {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  color: var(--muted);
  pointer-events: none;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
