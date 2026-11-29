<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { CircleCheckFilled, WarningFilled } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import BrandMark from '../components/BrandMark.vue'
import LanguageSwitcher from '../components/LanguageSwitcher.vue'
import ThemeSwitcher from '../components/ThemeSwitcher.vue'
import { api } from '../api/client'
import type { PublicShootPlanQuestionnaire, ShootPlanQuestionnaire } from '../api/types'
import { emptyShootPlanQuestionnaire, normalizeShootPlanQuestionnaire, SHOOT_PLAN_FOCUS_PRESETS, SHOOT_PLAN_STYLES } from '../shoot-plan/questionnaire'
import { shootingTimeLabel } from '../projects/workflowPresentation'

const route = useRoute()
const { t, locale } = useI18n()
const token = computed(() => String(route.params.token || ''))
const view = ref<PublicShootPlanQuestionnaire | null>(null)
const questionnaire = ref<ShootPlanQuestionnaire>(emptyShootPlanQuestionnaire())
const loading = ref(true)
const unavailable = ref(false)
const submitting = ref(false)
const editing = ref(false)
const customFocus = ref('')

const shootMeta = computed(() => {
  const shooting = view.value?.shooting
  if (!shooting) return ''
  return [shootingTimeLabel(shooting, locale.value), shooting.location.trim(), shooting.person.trim()].filter(Boolean).join(' · ')
})
const submittedAt = computed(() => view.value?.questionnaire_submitted_at ? formatDateTime(view.value.questionnaire_submitted_at) : '')

function formatDateTime(value: string): string {
  try { return new Intl.DateTimeFormat(locale.value, { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) }
  catch { return '' }
}

function focusLabel(preset: string): string {
  const map: Record<string, string> = { 宝宝跑动: 'running', 牵手: 'holdingHands', 拥抱: 'hug', 全家合照: 'familyPhoto', 细节抓拍: 'details', 道具互动: 'props' }
  return t(`publicQuestionnaire.focusPreset.${map[preset] || 'details'}`)
}

/** 只加载公开页需要的最小字段，并把项目拍摄地点和时间作为默认值，减少客户填写成本。 */
async function load() {
  loading.value = true
  unavailable.value = false
  try {
    const result = await api.publicShootPlanQuestionnaire(token.value)
    view.value = result
    questionnaire.value = normalizeShootPlanQuestionnaire(result.questionnaire)
    if (!questionnaire.value.location) questionnaire.value.location = result.shooting.location
    if (!questionnaire.value.time && result.shooting.start_at) questionnaire.value.time = shootingTimeLabel(result.shooting, locale.value)
    editing.value = !result.submitted
  } catch { unavailable.value = true }
  finally { loading.value = false }
}

function addFocus() {
  const value = customFocus.value.trim()
  if (!value || questionnaire.value.focus.includes(value)) { customFocus.value = ''; return }
  if (questionnaire.value.focus.length >= 10) { ElMessage.warning(t('publicQuestionnaire.focusLimit')); return }
  questionnaire.value.focus.push(value)
  customFocus.value = ''
}

/** 客户提交只保存问卷答案；服务端会同步计算规则标签和参考图，摄影师再决定是否生成完整策划。 */
async function submit() {
  if (submitting.value) return
  if (!questionnaire.value.people.trim() && questionnaire.value.people_count < 1) {
    ElMessage.warning(t('publicQuestionnaire.peopleRequired'))
    return
  }
  submitting.value = true
  try {
    const result = await api.submitPublicShootPlanQuestionnaire(token.value, questionnaire.value)
    view.value = result
    editing.value = false
    ElMessage.success(t('publicQuestionnaire.submitSuccess'))
  } catch { ElMessage.error(t('publicQuestionnaire.submitFailed')) }
  finally { submitting.value = false }
}

onMounted(() => { void load() })
</script>

<template>
  <main id="main-content" class="public-questionnaire-page">
    <section class="public-questionnaire-shell">
      <header class="public-questionnaire-header">
        <RouterLink class="public-brand" to="/inspirations"><BrandMark size="small" /><strong>{{ t('common.brand') }}</strong></RouterLink>
        <div class="public-questionnaire-actions"><ThemeSwitcher /><LanguageSwitcher /></div>
      </header>

      <div v-if="loading" class="public-questionnaire-state" role="status">{{ t('publicQuestionnaire.loading') }}</div>
      <section v-else-if="unavailable || !view" class="public-questionnaire-state is-error"><el-icon aria-hidden="true"><WarningFilled /></el-icon><p>{{ t('publicQuestionnaire.unavailable') }}</p></section>
      <template v-else>
        <section class="public-questionnaire-intro">
          <p>{{ t('publicQuestionnaire.eyebrow') }}</p>
          <h1>{{ t('publicQuestionnaire.title') }}</h1>
          <span>{{ view.title }}<template v-if="shootMeta"> · {{ shootMeta }}</template></span>
        </section>

        <section v-if="view.submitted && !editing" class="public-questionnaire-success">
          <el-icon aria-hidden="true"><CircleCheckFilled /></el-icon>
          <h2>{{ t('publicQuestionnaire.submittedTitle') }}</h2>
          <p>{{ t('publicQuestionnaire.submittedHint') }}</p>
          <p v-if="submittedAt" class="submitted-time">{{ t('publicQuestionnaire.submittedAt') }}{{ submittedAt }}</p>
          <el-button @click="editing = true">{{ t('publicQuestionnaire.editAgain') }}</el-button>
        </section>

        <section v-else class="public-questionnaire-form">
          <p class="form-hint">{{ t('publicQuestionnaire.hint') }}</p>
          <label>{{ t('publicQuestionnaire.people') }}<el-input v-model="questionnaire.people" maxlength="200" :placeholder="t('publicQuestionnaire.peoplePlaceholder')" /></label>
          <label>{{ t('publicQuestionnaire.peopleCount') }}<el-input-number v-model="questionnaire.people_count" :min="0" :max="30" controls-position="right" /></label>
          <label>{{ t('publicQuestionnaire.babyAge') }}<el-input v-model="questionnaire.baby_age" maxlength="32" :placeholder="t('publicQuestionnaire.babyAgePlaceholder')" /></label>
          <div class="field-group"><span>{{ t('publicQuestionnaire.gender') }}</span><el-radio-group v-model="questionnaire.baby_gender"><el-radio value="">{{ t('publicQuestionnaire.genderNone') }}</el-radio><el-radio value="boy">{{ t('publicQuestionnaire.genderBoy') }}</el-radio><el-radio value="girl">{{ t('publicQuestionnaire.genderGirl') }}</el-radio></el-radio-group></div>
          <label>{{ t('publicQuestionnaire.location') }}<el-input v-model="questionnaire.location" maxlength="240" :placeholder="t('publicQuestionnaire.locationPlaceholder')" /></label>
          <label>{{ t('publicQuestionnaire.time') }}<el-input v-model="questionnaire.time" maxlength="120" :placeholder="t('publicQuestionnaire.timePlaceholder')" /></label>
          <div class="field-group is-wide"><span>{{ t('publicQuestionnaire.styles') }}</span><el-checkbox-group v-model="questionnaire.styles"><el-checkbox v-for="style in SHOOT_PLAN_STYLES" :key="style" :value="style">{{ t(`publicQuestionnaire.style.${style}`) }}</el-checkbox></el-checkbox-group></div>
          <div class="field-group is-wide"><span>{{ t('publicQuestionnaire.focus') }}</span><el-checkbox-group v-model="questionnaire.focus"><el-checkbox v-for="preset in SHOOT_PLAN_FOCUS_PRESETS" :key="preset" :value="preset">{{ focusLabel(preset) }}</el-checkbox></el-checkbox-group><div class="inline-add"><el-input v-model="customFocus" maxlength="40" :placeholder="t('publicQuestionnaire.focusPlaceholder')" @keyup.enter="addFocus" /><el-button @click="addFocus">{{ t('publicQuestionnaire.add') }}</el-button></div></div>
          <label class="is-wide">{{ t('publicQuestionnaire.dislikes') }}<el-input v-model="questionnaire.dislikes" maxlength="1000" :placeholder="t('publicQuestionnaire.dislikesPlaceholder')" /></label>
          <label class="is-wide">{{ t('publicQuestionnaire.props') }}<el-input v-model="questionnaire.props" maxlength="240" :placeholder="t('publicQuestionnaire.propsPlaceholder')" /></label>
          <label class="is-wide">{{ t('publicQuestionnaire.notes') }}<el-input v-model="questionnaire.notes" type="textarea" :rows="4" maxlength="2000" :placeholder="t('publicQuestionnaire.notesPlaceholder')" /></label>
          <p class="form-privacy">{{ t('publicQuestionnaire.privacy') }}</p>
          <div class="form-actions"><el-button v-if="view.submitted" @click="editing = false">{{ t('publicQuestionnaire.cancelEdit') }}</el-button><el-button type="primary" :loading="submitting" @click="submit">{{ t('publicQuestionnaire.submit') }}</el-button></div>
        </section>
      </template>
    </section>
  </main>
</template>

<style scoped>
.public-questionnaire-page { min-height: 100svh; padding: 24px 16px 56px; background: var(--bg); }
.public-questionnaire-shell { width: min(760px, 100%); margin: 0 auto; }
.public-questionnaire-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 32px; }
.public-brand { display: inline-flex; align-items: center; gap: 8px; color: var(--ink); text-decoration: none; }
.public-questionnaire-actions { display: flex; align-items: center; gap: 8px; }
.public-questionnaire-state { display: grid; min-height: 50vh; place-items: center; gap: 12px; color: var(--muted); text-align: center; }
.public-questionnaire-state.is-error { color: var(--danger); }
.public-questionnaire-state .el-icon { width: 38px; height: 38px; }
.public-questionnaire-intro { margin-bottom: 24px; }
.public-questionnaire-intro > p { margin: 0 0 6px; color: var(--accent); font-size: 13px; }
.public-questionnaire-intro h1 { margin: 0 0 8px; font-size: clamp(24px, 5vw, 34px); line-height: 1.3; }
.public-questionnaire-intro span { color: var(--muted); font-size: 14px; overflow-wrap: anywhere; }
.public-questionnaire-success { display: grid; justify-items: center; gap: 10px; padding: 48px 24px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); text-align: center; }
.public-questionnaire-success .el-icon { width: 48px; height: 48px; color: var(--success); }
.public-questionnaire-success h2 { margin: 4px 0 0; font-size: 20px; font-weight: 500; }
.public-questionnaire-success p { margin: 0; color: var(--muted); }
.public-questionnaire-success .submitted-time { font-size: 13px; }
.public-questionnaire-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px; padding: 24px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); }
.public-questionnaire-form .form-hint, .public-questionnaire-form .form-privacy, .public-questionnaire-form .form-actions, .public-questionnaire-form .is-wide { grid-column: 1 / -1; }
.public-questionnaire-form label, .public-questionnaire-form .field-group { display: grid; gap: 6px; color: var(--muted); font-size: 13px; }
.public-questionnaire-form :deep(.el-input-number) { width: 100%; }
.field-group > span { color: var(--muted); font-size: 13px; }
.inline-add { display: flex; gap: 8px; margin-top: 8px; }
.inline-add :deep(.el-input) { flex: 1; }
.form-hint, .form-privacy { margin: 0; color: var(--muted); font-size: 13px; }
.form-actions { display: flex; justify-content: flex-end; gap: 8px; }
.form-actions :deep(.el-button) { margin-left: 0; }
@media (max-width: 640px) {
  .public-questionnaire-page { padding: 16px 10px 40px; }
  .public-questionnaire-form { grid-template-columns: minmax(0, 1fr); padding: 18px; }
  .public-questionnaire-header { margin-bottom: 24px; }
  .public-questionnaire-form :deep(.el-button) { min-height: 44px; }
}
</style>
