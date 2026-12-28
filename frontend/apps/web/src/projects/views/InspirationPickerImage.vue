<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { loadDetailImage } from '../../images/detailImages'

const props = defineProps<{ storekey: string; label: string; fill?: boolean }>()
const url = ref('')
let requestVersion = 0

/** 灵感图库选择器挂载即预取完整工作图，卸载时释放 object URL。 */
onMounted(async () => {
  const version = ++requestVersion
  try { const blob = await loadDetailImage(props.storekey); if (version === requestVersion) url.value = URL.createObjectURL(blob) }
  catch { /* 列表仍显示无图占位，不影响选择其它灵感图。 */ }
})
onBeforeUnmount(() => { requestVersion += 1; if (url.value) URL.revokeObjectURL(url.value) })
</script>

<template><span class="picker-image" :class="{ 'is-fill': fill }"><img v-if="url" :src="url" :alt="label" loading="eager" /><span v-else>{{ label.slice(0, 1) }}</span></span></template>

<style scoped>
/* 界面表面与控件使用全局主题令牌；图片、文档和用户自选封面颜色保持原数据。 */
.picker-image { display: grid; width: 100%; aspect-ratio: 1; overflow: hidden; place-items: center; border-radius: var(--radius-control); background: var(--surface-muted); color: var(--muted); font-size: 24px; }
.picker-image img { width: 100%; height: 100%; object-fit: cover; }
/* 选择器卡片铺满模式：不再保留独立圆角与固定方形比例，由卡片容器决定尺寸并裁切；改为块级后图片百分比高度才能按卡片高度计算，object-fit 居中裁切而不是只露出顶部。 */
.picker-image.is-fill { display: block; height: 100%; aspect-ratio: auto; border-radius: 0; }
</style>
