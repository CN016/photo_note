<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'

const props = defineProps<{ projectId: string; storekey: string; label: string }>()
const { t } = useI18n({ useScope: 'global' })
const url = ref('')
const failed = ref(false)
let requestVersion = 0

/** 项目附件图通过项目授权接口读取；离开卡片或切换图片时释放临时地址。 */
async function loadImage(): Promise<void> {
  const version = ++requestVersion
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = ''
  failed.value = false
  try {
    const blob = await api.projectAttachmentContent(props.projectId, props.storekey)
    if (version === requestVersion) url.value = URL.createObjectURL(blob)
  } catch {
    if (version === requestVersion) failed.value = true
  }
}

watch(() => `${props.projectId}:${props.storekey}`, () => { void loadImage() })
onMounted(() => { void loadImage() })
onBeforeUnmount(() => {
  requestVersion += 1
  if (url.value) URL.revokeObjectURL(url.value)
})
</script>

<template>
  <figure class="script-attachment-image">
    <img v-if="url" :src="url" :alt="label" loading="lazy" draggable="false" />
    <span v-else-if="failed" role="alert">{{ t('scripts.imageUnavailable') }}</span>
    <span v-else role="status">{{ t('scripts.loadingImage') }}</span>
  </figure>
</template>

<style scoped>
.script-attachment-image {
  display: grid;
  width: 100%;
  aspect-ratio: 4 / 5;
  margin: 0;
  place-items: center;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface-muted);
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
.script-attachment-image img { display: block; width: 100%; height: 100%; object-fit: cover; -webkit-user-drag: none; }
</style>
