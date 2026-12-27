<script setup lang="ts">
import { Star, StarFilled } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'

/** 摄影师与客户使用独立星级，选择同一级再次点击会清除；只读状态不抢焦点。 */
const props = withDefaults(defineProps<{ modelValue: number; disabled?: boolean; size?: 'small' | 'default' | 'large'; namespace?: string; readonly?: boolean; label?: string }>(), {
  disabled: false,
  readonly: false,
  size: 'default',
  namespace: 'delivery',
})
const emit = defineEmits<{ change: [value: number] }>()
const { t } = useI18n()
const tr = (key: string, args: Record<string, string | number> = {}) => t(`${props.namespace}.${key}`, args)
const stars = [1, 2, 3, 4, 5]
function choose(value: number) {
  if (props.disabled || props.readonly) return
  emit('change', props.modelValue === value ? 0 : value)
}
</script>

<template>
  <div class="delivery-stars" :class="`is-${size}`" :role="readonly ? 'img' : 'group'" :aria-label="readonly ? (modelValue ? tr('ratingStars',{count:modelValue}) : tr('ratingUnrated')) : label || tr('rating')">
    <button v-for="value in stars" :key="value" type="button" class="star-button" :class="{ filled: value <= modelValue }" :disabled="disabled || readonly" :aria-label="tr('ratingSet', { count: value })" :aria-pressed="value <= modelValue" @click.stop="choose(value)">
      <el-icon><StarFilled v-if="value <= modelValue" /><Star v-else /></el-icon>
    </button>
  </div>
</template>

<style scoped>
.delivery-stars{display:inline-flex;align-items:center;gap:1px}.star-button{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;background:transparent;color:var(--el-text-color-placeholder);cursor:pointer;border-radius:4px}.star-button:hover:not(:disabled){color:var(--el-color-warning)}.star-button.filled{color:var(--el-color-warning)}.star-button:disabled{cursor:default}.delivery-stars[role="group"] .star-button:disabled{opacity:.65}.star-button:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:1px}.is-small .star-button{width:24px;height:28px;font-size:16px}.is-large .star-button{width:44px;height:44px;font-size:24px}
.delivery-stars[role="img"]{pointer-events:none}
@media(pointer:coarse){.is-small .star-button{width:clamp(26px,8vw,44px);height:44px;font-size:18px}}
</style>
