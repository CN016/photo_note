<script setup lang="ts">
import { computed, ref } from 'vue'
import { buildColorRingSegments } from '../images/colorRing'

/** 环形色盘只展示颜色占比，不重新计算像素；点击扇区在圆环中心显示色值和占比。 */
interface PaletteColor {
  hex: string
  percentage: number
}

const props = defineProps<{
  palette: PaletteColor[]
  otherPercentage: number
  otherLabel: string
  hintLabel: string
  label: string
  locale: string
}>()

const radius = 46
const circumference = 2 * Math.PI * radius
const selectedKey = ref('')

/** 把主色和其他颜色拼成环形扇区；间隙避免相邻扇区颜色粘连。 */
const segments = computed(() => buildColorRingSegments(props.palette, props.otherPercentage, props.otherLabel, circumference))

const active = computed(() => segments.value.find(color => color.key === selectedKey.value) || segments.value[0])

function select(key: string) {
  selectedKey.value = key
}

function percent(value: number) {
  return `${new Intl.NumberFormat(props.locale, { maximumFractionDigits: 2 }).format(value)}%`
}
</script>

<template>
  <div class="color-ring-wrap">
    <svg class="color-ring-svg" viewBox="0 0 120 120" role="group" :aria-label="label">
      <defs>
        <pattern id="color-ring-other-pattern" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="var(--surface-soft, #e8e4db)" />
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--ink-soft, #8d877d)" stroke-width="2" opacity=".55" />
        </pattern>
      </defs>
      <circle class="color-ring-track" cx="60" cy="60" :r="radius" fill="none" stroke-width="18" />
      <circle
        v-for="segment in segments"
        :key="segment.key"
        class="color-ring-segment"
        :class="{ 'is-active': active?.key === segment.key }"
        cx="60"
        cy="60"
        :r="radius"
        fill="none"
        :stroke="segment.hex || 'url(#color-ring-other-pattern)'"
        stroke-width="18"
        :stroke-dasharray="`${segment.dash} ${circumference}`"
        :stroke-dashoffset="-segment.start / 100 * circumference"
        transform="rotate(-90 60 60)"
        role="button"
        tabindex="0"
        :aria-label="`${segment.label} ${percent(segment.percentage)}`"
        :aria-pressed="active?.key === segment.key"
        @click="select(segment.key)"
        @keydown.enter.prevent="select(segment.key)"
        @keydown.space.prevent="select(segment.key)"
      />
    </svg>
    <div class="color-ring-center" aria-live="polite">
      <template v-if="active">
        <span
          class="color-ring-swatch"
          :class="{ 'is-other': !active.hex }"
          :style="active.hex ? { backgroundColor: active.hex } : undefined"
          aria-hidden="true"
        />
        <strong>{{ active.hex || otherLabel }}</strong>
        <span class="color-ring-percent">{{ percent(active.percentage) }}</span>
      </template>
    </div>
    <p class="color-ring-hint">{{ hintLabel }}</p>
  </div>
</template>

<style scoped>
.color-ring-wrap { position: relative; display: grid; justify-items: center; width: min(200px, 62vw); margin: 4px auto 0; }
.color-ring-svg { display: block; width: 100%; overflow: visible; }
.color-ring-track { stroke: color-mix(in srgb, var(--ink) 12%, transparent); }
.color-ring-segment { cursor: pointer; outline: none; transition: stroke-width 160ms ease, filter 160ms ease, opacity 160ms ease; opacity: .9; }
.color-ring-segment:hover, .color-ring-segment:focus-visible { stroke-width: 22; opacity: 1; filter: drop-shadow(0 2px 5px rgb(0 0 0 / 20%)); }
.color-ring-segment.is-active { stroke-width: 23; opacity: 1; filter: drop-shadow(0 3px 7px rgb(0 0 0 / 24%)); }
.color-ring-center { position: absolute; inset: 21%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; pointer-events: none; text-align: center; }
.color-ring-swatch { width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 12%); }
.color-ring-swatch.is-other { background: repeating-linear-gradient(45deg, var(--surface-soft, #e8e4db) 0 4px, var(--ink-soft, #8d877d) 4px 5px); }
.color-ring-center strong { max-width: 100%; color: var(--ink); font-size: 12px; line-height: 1.2; overflow-wrap: anywhere; }
.color-ring-percent { color: var(--ink-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
.color-ring-hint { margin: 0; color: var(--ink-soft); font-size: 11px; text-align: center; }
@media (max-width: 420px) { .color-ring-wrap { width: 176px; } }
</style>
