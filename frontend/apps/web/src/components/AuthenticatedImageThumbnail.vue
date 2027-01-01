<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { loadDetailImage } from '../images/detailImages'
import { isTransientRequestError } from '../api/types'

const props = withDefaults(defineProps<{ storekey: string; label: string; shape?: 'portrait' | 'square' }>(), { shape: 'portrait' })
const emit = defineEmits<{ preview: [] }>()
const { t } = useI18n()
const element = ref<HTMLElement | null>(null)
const imageUrl = ref('')
const failed = ref(false)
const loading = ref(false)
let requestVersion = 0
let retryTimer: number | undefined
let retryAttempt = 0
let retryableFailure = false

function clearRetry(): void {
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
}

function scheduleRetry(): void {
  if (retryTimer !== undefined || document.visibilityState === 'hidden') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const delay = Math.min(30_000, 3_000 * 2 ** Math.min(retryAttempt, 4))
  retryAttempt += 1
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    if (failed.value) void loadImage()
  }, delay)
}

function retryFailedImage(): void {
  if (failed.value && retryableFailure) void loadImage()
}

function retryFailedImageWhenVisible(): void {
  if (document.visibilityState === 'visible') retryFailedImage()
}

/** 列表挂载即通过 Access Token 预取完整附件，并撤销临时对象地址。 */
async function loadImage() {
  const version = ++requestVersion
  clearRetry()
  loading.value = true
  failed.value = false
  retryableFailure = false
  try {
    const blob = await loadDetailImage(props.storekey)
    if (version !== requestVersion) return
    imageUrl.value = URL.createObjectURL(blob)
    retryAttempt = 0
  } catch (error) {
    if (version === requestVersion) {
      failed.value = true
      retryableFailure = isTransientRequestError(error)
      if (retryableFailure) scheduleRetry()
    }
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

/** 全部已加载条目主动预取，实际网络并发由共享缓存队列限制；瞬时失败后支持自动恢复。 */
onMounted(() => {
  window.addEventListener('online', retryFailedImage)
  document.addEventListener('visibilitychange', retryFailedImageWhenVisible)
  void loadImage()
})

onBeforeUnmount(() => {
  clearRetry()
  window.removeEventListener('online', retryFailedImage)
  document.removeEventListener('visibilitychange', retryFailedImageWhenVisible)
  requestVersion += 1
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
})
</script>

<template>
  <button ref="element" class="authenticated-image-thumbnail" :class="`is-${shape}`" type="button" :aria-label="label" @click="emit('preview')">
    <img v-if="imageUrl" :src="imageUrl" alt="" loading="eager" decoding="async" />
    <span v-else-if="failed">{{ t('console.imageUnavailable') }}</span>
    <span v-else aria-hidden="true"></span>
  </button>
</template>
