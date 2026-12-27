<script setup lang="ts">
import type { Component } from 'vue'

/** 统一承载点击展开的工具与详情。保留键盘按钮语义，在小屏上限制浮层宽度和滚动范围。 */
defineProps<{ label: string; icon?: Component; iconOnly?: boolean; filename?: boolean; disabled?: boolean; wide?: boolean; active?: boolean }>()
</script>

<template>
  <el-popover trigger="click" placement="bottom-start" :disabled="disabled" :width="wide ? 'min(420px, 90vw)' : 'min(290px, 90vw)'" :persistent="false">
    <template #reference>
      <button v-if="filename" type="button" class="filename" :title="label">{{ label }}</button>
      <button v-else type="button" :aria-label="label" :title="label" :disabled="disabled" class="menu-trigger" :class="{active,compact:iconOnly}">
        <el-icon v-if="icon"><component :is="icon"/></el-icon>
        <template v-if="!iconOnly">{{ label }}</template>
      </button>
    </template>
    <div class="delivery-menu"><slot /></div>
  </el-popover>
</template>

<style scoped>
.menu-trigger{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:36px;min-height:36px;border:0;border-radius:8px;padding:0 8px;background:transparent;font:inherit;font-size:13px;color:var(--el-text-color-regular);cursor:pointer}
.menu-trigger.compact{font-size:18px;padding:0}
.menu-trigger.active,.menu-trigger:hover,.menu-trigger[aria-expanded=true]{background:var(--el-color-primary-light-9);color:var(--el-color-primary)}
.menu-trigger:focus-visible{outline:2px solid var(--el-color-primary);outline-offset:1px}
@media(pointer:coarse){.menu-trigger{min-width:42px;min-height:44px}}
.filename{border:0;padding:0;background:none;color:var(--el-text-color-regular);font:inherit;cursor:pointer;max-width:100%;min-height:28px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
.filename:hover,.filename:focus-visible{color:var(--el-color-primary);text-decoration:underline}
.delivery-menu{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;max-height:min(62dvh,560px);overflow:auto;overflow-wrap:anywhere;padding:4px}
.delivery-menu :deep(.el-button){margin-left:0;white-space:normal;min-height:36px;height:auto}
.delivery-menu :deep(.el-button.is-text){justify-content:flex-start;border-radius:8px}
.delivery-menu :deep(p){margin:0;white-space:pre-wrap}
@media(pointer:coarse){.filename,.delivery-menu :deep(.el-button){min-height:40px}}
</style>
