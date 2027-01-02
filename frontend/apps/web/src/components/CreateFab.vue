<script setup lang="ts">
import { Plus } from '@element-plus/icons-vue'

const props = withDefaults(defineProps<{
  label: string
  to?: string
  standalone?: boolean
  disabled?: boolean
}>(), {
  to: '',
  standalone: false,
  disabled: false,
})
const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <RouterLink v-if="props.to" custom :to="props.to" v-slot="{ navigate }">
    <button class="create-fab" :class="{ 'is-standalone': props.standalone }" type="button" :disabled="props.disabled" :aria-label="props.label" :title="props.label" @click="navigate">
      <el-icon aria-hidden="true"><Plus /></el-icon>
    </button>
  </RouterLink>
  <button v-else class="create-fab" :class="{ 'is-standalone': props.standalone }" type="button" :disabled="props.disabled" :aria-label="props.label" :title="props.label" @click="emit('select')">
    <el-icon aria-hidden="true"><Plus /></el-icon>
  </button>
</template>

<style scoped>
.create-fab { position: fixed; z-index: 45; right: 22px; bottom: calc(82px + env(safe-area-inset-bottom)); display: grid; width: 56px; height: 56px; place-items: center; padding: 0; border: 0; border-radius: 50%; background: linear-gradient(180deg, #7D88FF, #5B6CFF); box-shadow: 0 14px 30px rgb(91 108 255 / 34%), inset 0 1px 0 rgb(255 255 255 / 38%); color: #fff; cursor: pointer; font-size: 26px; transition: background-color .16s ease, transform .16s ease, box-shadow .16s ease; }
.create-fab:hover:not(:disabled) { background: linear-gradient(180deg, #8A94FF, #6878FF); box-shadow: 0 16px 34px rgb(91 108 255 / 40%), inset 0 1px 0 rgb(255 255 255 / 42%); transform: translateY(-2px); }
.create-fab:active:not(:disabled) { background: linear-gradient(180deg, #6878FF, #4F5FF2); transform: translateY(0); }
.create-fab:focus-visible { outline: 3px solid var(--focus); outline-offset: 4px; }
.create-fab.is-standalone { bottom: calc(20px + env(safe-area-inset-bottom)); }
@media (max-width: 768px) {
  .create-fab { right: 16px; width: 54px; height: 54px; border-radius: 50%; font-size: 25px; }
}
@media (prefers-reduced-motion: reduce) {
  .create-fab { transition: none; }
}
</style>
