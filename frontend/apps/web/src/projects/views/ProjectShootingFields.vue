<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Location } from '@element-plus/icons-vue'
import type { ProjectShooting } from '../../api/types'
import { chinaDateTimeInput, toChinaTimestamp } from '../../schedule/scheduleUtils'
import { hasShootingCoordinates, shootingNavigationUrl } from '../shootingPresentation'

const props = withDefaults(defineProps<{ modelValue: ProjectShooting; readOnly: boolean; error?: string; compact?: boolean; supportsCardDetails?: boolean }>(), { supportsCardDetails: true })
const emit = defineEmits<{ 'update:modelValue': [value: ProjectShooting] }>()
const { t } = useI18n()
const locating = ref(false)
/** 拍摄内容预设仅作快捷填入，实际值始终允许自由输入并随项目保存。 */
const contentPresetKeys = ['family', 'wedding', 'travel', 'portrait', 'event'] as const
const contentPresets = computed(() => contentPresetKeys.map(key => ({
  key,
  label: t(`projects.shooting.contentPresets.${key}`),
})))
const hasCoordinates = computed(() => props.supportsCardDetails && hasShootingCoordinates(props.modelValue))
const locationMapUrl = computed(() => shootingNavigationUrl(props.modelValue))

/** 字段更新生成小对象快照，交给策划现有修订保存管线；不直接写接口或更改资源归属。 */
function update<K extends keyof ProjectShooting>(key: K, value: ProjectShooting[K]) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}
function timeInput(key: 'start_at' | 'end_at', event: Event) {
  const value = (event.target as HTMLInputElement).value
  update(key, value ? toChinaTimestamp(value) : null)
}
/** 手动修改地点文字时清除旧坐标，避免文案指向新地点而导航仍跳到上一次定位。 */
function updateLocation(value: string) {
  emit('update:modelValue', { ...props.modelValue, location: value, location_lat: null, location_lng: null })
}
/** 预设只改拍摄内容，不触碰已填写的名称、时间、人物或定位。 */
function selectContent(value: string) {
  if (!props.readOnly) update('content', value)
}
/** 仅在用户点击时请求浏览器定位；取消、拒绝或超时都以明确文案反馈，不影响手动输入。 */
function locateCurrent() {
  if (props.readOnly || locating.value || !props.supportsCardDetails) return
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    ElMessage.error(t('projects.shooting.locationUnsupported'))
    return
  }
  locating.value = true
  navigator.geolocation.getCurrentPosition(position => {
    locating.value = false
    const { latitude, longitude } = position.coords
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      ElMessage.error(t('projects.shooting.locationFailed'))
      return
    }
    // 已有地点名称时保留文案供用户修正，只补充精确坐标；为空时给出可替换的“当前位置”。
    emit('update:modelValue', {
      ...props.modelValue,
      location: props.modelValue.location.trim() || t('projects.shooting.currentLocation'),
      location_lat: latitude,
      location_lng: longitude,
    })
  }, error => {
    locating.value = false
    // W3C GeolocationPositionError：1 为权限拒绝，3 为超时，其余按不可用处理。
    const key = error.code === 1 ? 'locationDenied' : error.code === 3 ? 'locationTimeout' : 'locationFailed'
    ElMessage.error(t(`projects.shooting.${key}`))
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 })
}
</script>

<template>
  <section class="shooting-details" :class="{ 'is-compact': compact }" :aria-label="t('projects.shooting.title')">
    <h2>{{ t('projects.shooting.title') }}</h2>
    <div class="shooting-fields">
      <div v-if="supportsCardDetails" class="shoot-content">
        <label for="shoot-content">{{ t('projects.shooting.content') }}</label>
        <el-input id="shoot-content" :model-value="modelValue.content" maxlength="120" show-word-limit :disabled="readOnly" :placeholder="t('projects.shooting.contentPlaceholder')" @update:model-value="update('content', $event)" />
        <div class="shoot-content-presets" role="group" :aria-label="t('projects.shooting.contentPresetLabel')">
          <span>{{ t('projects.shooting.contentPresetLabel') }}</span>
          <button v-for="preset in contentPresets" :key="preset.key" type="button" :class="{ 'is-active': modelValue.content === preset.label }" :aria-pressed="modelValue.content === preset.label" :disabled="readOnly" @click="selectContent(preset.label)">{{ preset.label }}</button>
        </div>
      </div>
      <label for="shoot-start">{{ t('projects.shooting.start') }}<input id="shoot-start" type="datetime-local" :value="modelValue.start_at ? chinaDateTimeInput(modelValue.start_at) : ''" :disabled="readOnly" @change="timeInput('start_at', $event)" /></label>
      <label for="shoot-end">{{ t('projects.shooting.end') }}<input id="shoot-end" type="datetime-local" :value="modelValue.end_at ? chinaDateTimeInput(modelValue.end_at) : ''" :disabled="readOnly" @change="timeInput('end_at', $event)" /></label>
      <div class="shoot-location">
        <label for="shoot-location">{{ t('projects.shooting.location') }}</label>
        <div class="shooting-location-row">
          <el-input id="shoot-location" :model-value="modelValue.location" maxlength="240" :disabled="readOnly" :placeholder="t(supportsCardDetails ? 'projects.shooting.locationPlaceholder' : 'projects.shooting.locationNamePlaceholder')" @update:model-value="updateLocation" />
          <el-button v-if="supportsCardDetails" :icon="Location" :loading="locating" :disabled="readOnly" @click="locateCurrent">{{ t(locating ? 'projects.shooting.locating' : hasCoordinates ? 'projects.shooting.relocate' : 'projects.shooting.locate') }}</el-button>
        </div>
        <div v-if="locationMapUrl" class="shooting-location-meta">
          <span v-if="hasCoordinates">{{ t('projects.shooting.locateReady') }}</span>
          <a :href="locationMapUrl" target="_blank" rel="noopener noreferrer"><el-icon aria-hidden="true"><Location /></el-icon>{{ t('projects.shooting.openLocation') }}</a>
        </div>
      </div>
      <label for="shoot-person">{{ t('projects.shooting.person') }}<el-input id="shoot-person" :model-value="modelValue.person" maxlength="120" :disabled="readOnly" :placeholder="t('projects.shooting.personPlaceholder')" @update:model-value="update('person', $event)" /></label>
      <div class="shoot-kind"><span id="shoot-kind-label">{{ t('projects.shooting.kind') }}</span><el-radio-group :model-value="modelValue.kind" :disabled="readOnly" aria-labelledby="shoot-kind-label" @update:model-value="update('kind', $event as ProjectShooting['kind'])"><el-radio-button value="photo">{{ t('projects.shooting.photo') }}</el-radio-button><el-radio-button value="video">{{ t('projects.shooting.video') }}</el-radio-button></el-radio-group></div>
    </div>
    <p v-if="error" class="shooting-error" role="alert">{{ error }}</p>
    <slot />
  </section>
</template>

<style scoped>
.shooting-details { margin: 0 0 24px; padding: 20px 24px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.shooting-details.is-compact { margin: 0; padding: 0; border: 0; background: transparent; }
h2 { font-size: 16px; font-weight: 500; margin: 0 0 16px; }
.shooting-fields { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 16px 24px; }
label, .shoot-kind, .shoot-content, .shoot-location { display: flex; min-width: 0; flex-direction: column; gap: 8px; font-size: 13px; color: var(--muted); }
input { width: 100%; min-width: 0; min-height: 44px; border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; font: inherit; font-size: 16px; color: var(--ink); background: var(--surface); color-scheme: inherit; box-sizing: border-box; }
.shooting-error { margin: 12px 0 0; color: var(--danger); font-size: 14px; }
input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.shooting-fields :deep(.el-input__wrapper) { min-height: 44px; box-sizing: border-box; }
.shoot-kind, .shoot-content { grid-column: 1 / -1; }
.shoot-kind :deep(.el-radio-button__inner) { min-height: 44px; display: flex; align-items: center; }
.shoot-kind :deep(.el-radio-button.is-active .el-radio-button__inner) { color: var(--accent-ink); }
.shoot-content-presets { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; line-height: 1.2; }
.shoot-content-presets > span { margin-right: 2px; }
.shoot-content-presets button { min-height: 32px; padding: 0 11px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface-muted); color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; transition: color .18s ease, border-color .18s ease, background-color .18s ease; }
.shoot-content-presets button:hover:not(:disabled) { color: var(--ink); border-color: color-mix(in srgb, var(--accent) 42%, var(--line)); }
.shoot-content-presets button.is-active { border-color: color-mix(in srgb, var(--accent) 48%, var(--line)); background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.shoot-content-presets button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.shoot-content-presets button:disabled { cursor: not-allowed; opacity: .56; }
.shooting-location-row { display: flex; align-items: center; gap: 8px; }
.shooting-location-row :deep(.el-input) { flex: 1; min-width: 0; }
.shooting-location-row :deep(.el-button) { flex: 0 0 auto; min-height: 44px; margin: 0; }
.shooting-location-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 12px; line-height: 1.35; }
.shooting-location-meta a { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); font-weight: 500; text-decoration: none; }
.shooting-location-meta a:hover { color: var(--accent-hover); text-decoration: underline; }
.shooting-location-meta a:focus-visible { border-radius: 4px; outline: 2px solid var(--accent); outline-offset: 2px; }
.shooting-location-meta .el-icon { font-size: 13px; }
@media (max-width: 640px) { .shooting-details { padding: 16px; } .shooting-fields { grid-template-columns: minmax(0,1fr); gap: 16px; } }
</style>
