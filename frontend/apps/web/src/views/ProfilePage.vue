<script setup lang="ts">
import ContentZoom from '../components/ContentZoom.vue'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { ArrowRight, ChatDotRound, ChatLineRound, Wallet } from '@element-plus/icons-vue'
import { api } from '../api/client'
import { ApiError } from '../api/types'
import { prepareImageUpload, type PreparedImageUpload } from '../imageUpload'
import { useAuthStore } from '../stores/auth'
import { useAppShellStore } from '../stores/appShell'
import { useFeedbackStore } from '../stores/feedback'
import { loadPlanningMessages } from '../planningMessages'
import ThemeSwitcher from '../components/ThemeSwitcher.vue'
import LanguageSwitcher from '../components/LanguageSwitcher.vue'

const { t } = useI18n()
const auth = useAuthStore()
const appShell = useAppShellStore()
const feedback = useFeedbackStore()
const nickname = ref(auth.user?.nickname ?? '')
const avatarUrl = computed(() => {
  const user = auth.user
  return user && appShell.avatarBusinessID === user.business_id && appShell.avatarStoreKey === user.avatar_key ? appShell.avatarSrc : ''
})
const pendingAvatar = ref<PreparedImageUpload | null>(null)
const avatarInput = ref<HTMLInputElement>()
const profileBusy = ref(false)
const passwordBusy = ref(false)
const avatarBusy = ref(false)
const profileError = ref('')
const passwordError = ref('')
const planningUnread = ref(0)
const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
onBeforeRouteLeave(to => to.path !== '/spaces' || (!profileBusy.value && !passwordBusy.value && !avatarBusy.value && !pendingAvatar.value && nickname.value === auth.user?.nickname && !currentPassword.value && !newPassword.value && !confirmPassword.value))

async function chooseAvatar(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  avatarBusy.value = true
  profileError.value = ''
  try {
    const next = await prepareImageUpload(file)
    if (pendingAvatar.value) URL.revokeObjectURL(pendingAvatar.value.previewUrl)
    pendingAvatar.value = next
  } catch { profileError.value = t('register.avatarInvalid') }
  finally { avatarBusy.value = false }
}

async function saveProfile() {
  profileError.value = ''
  const trimmed = nickname.value.trim()
  if (Array.from(trimmed).length < 1 || Array.from(trimmed).length > 64) { profileError.value = t('register.nicknameInvalid'); return }
  profileBusy.value = true
  try {
    let avatarKey = auth.user?.avatar_key
    if (pendingAvatar.value) avatarKey = (await api.uploadAvatar(pendingAvatar.value.blob, pendingAvatar.value.filename)).storekey
    const user = await api.updateProfile({ nickname: trimmed, ...(avatarKey ? { avatar_key: avatarKey } : {}) })
    auth.user = user
    if (pendingAvatar.value) {
      if (user.avatar_key) appShell.cacheAvatar(user.business_id, user.avatar_key, pendingAvatar.value.blob)
      URL.revokeObjectURL(pendingAvatar.value.previewUrl)
      pendingAvatar.value = null
    }
    ElMessage.success(t('profile.profileSaved'))
  } catch (cause) {
    profileError.value = cause instanceof ApiError && cause.code === 'network' ? t('common.errors.network') : t('profile.profileError')
  } finally { profileBusy.value = false }
}

async function savePassword() {
  passwordError.value = ''
  if (Array.from(newPassword.value).length < 8 || Array.from(newPassword.value).length > 128) { passwordError.value = t('register.passwordInvalid'); return }
  if (newPassword.value !== confirmPassword.value) { passwordError.value = t('profile.passwordMismatch'); return }
  passwordBusy.value = true
  try {
    await api.changePassword(currentPassword.value, newPassword.value)
    currentPassword.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    ElMessage.success(t('profile.passwordChanged'))
  } catch { passwordError.value = t('profile.passwordError') }
  finally { passwordBusy.value = false }
}

/** “我的”快捷入口：读取现有交付事件通知的未读数；结尾款、加片尚无业务事件，不计入。 */
async function refreshPlanningUnread(): Promise<void> {
  try {
    const { items } = await loadPlanningMessages()
    planningUnread.value = items.filter(item => !item.read_at).length
  } catch {
    planningUnread.value = 0
  }
}

onMounted(() => { void refreshPlanningUnread() })

onBeforeUnmount(() => {
  if (pendingAvatar.value) URL.revokeObjectURL(pendingAvatar.value.previewUrl)
})
</script>

<template>
  <div class="workspace-page">
    <ContentZoom><main id="main-content" class="profile-main">
      <header class="profile-heading"><h1>{{ t('profile.title') }}</h1></header>
      <!-- 收支与策划总结消息直接放在“我的”首屏，分别进入现有收支账本与交付/策划消息视图；账户资料与偏好保留在下方。 -->
      <nav class="profile-shortcuts" :aria-label="t('profile.shortcutsLabel')">
        <RouterLink class="profile-shortcut" to="/ledger">
          <span class="profile-shortcut-icon" aria-hidden="true"><el-icon><Wallet /></el-icon></span>
          <span class="profile-shortcut-copy"><strong>{{ t('profile.ledgerShortcut') }}</strong><small>{{ t('profile.ledgerShortcutDescription') }}</small></span>
          <el-icon class="profile-shortcut-arrow" aria-hidden="true"><ArrowRight /></el-icon>
        </RouterLink>
        <RouterLink class="profile-shortcut" to="/planning-messages">
          <span class="profile-shortcut-icon" aria-hidden="true"><el-icon><ChatDotRound /></el-icon></span>
          <span class="profile-shortcut-copy"><strong>{{ t('profile.planningMessagesShortcut') }}</strong><small>{{ t('profile.planningMessagesShortcutDescription') }}</small></span>
          <span v-if="planningUnread" class="profile-shortcut-badge" :aria-label="t('profile.planningMessagesUnread', { count: planningUnread })">{{ planningUnread > 99 ? '99+' : planningUnread }}</span>
          <el-icon class="profile-shortcut-arrow" aria-hidden="true"><ArrowRight /></el-icon>
        </RouterLink>
      </nav>
      <div class="profile-grid">
        <section class="profile-card">
          <h2>{{ t('profile.eyebrow') }}</h2>
          <div class="profile-avatar-row">
            <el-avatar :size="88" :src="pendingAvatar?.previewUrl || avatarUrl">{{ nickname.slice(0, 1) }}</el-avatar>
            <div><span class="field-label">{{ t('profile.avatar') }}</span><input ref="avatarInput" class="sr-only" type="file" accept="image/*,.heic,.heif" :aria-label="t('profile.avatarChange')" @change="chooseAvatar" /><el-button :loading="avatarBusy" @click="avatarInput?.click()">{{ t('profile.avatarChange') }}</el-button></div>
          </div>
          <el-form label-position="top" @submit.prevent="saveProfile">
            <el-form-item :label="t('profile.nickname')"><el-input v-model="nickname" maxlength="64" :placeholder="t('profile.nicknamePlaceholder')" /></el-form-item>
            <el-form-item :label="t('login.phone')"><el-input :model-value="auth.user?.phone || ''" disabled /></el-form-item>
            <p v-if="profileError" class="form-error" role="alert">{{ profileError }}</p>
            <el-button type="primary" native-type="submit" :loading="profileBusy">{{ t('profile.saveProfile') }}</el-button>
          </el-form>
        </section>
        <section class="profile-card">
          <h2>{{ t('profile.passwordTitle') }}</h2>
          <el-form label-position="top" @submit.prevent="savePassword">
            <el-form-item :label="t('profile.currentPassword')"><el-input v-model="currentPassword" type="password" show-password autocomplete="current-password" /></el-form-item>
            <el-form-item :label="t('profile.newPassword')"><el-input v-model="newPassword" type="password" show-password autocomplete="new-password" :placeholder="t('profile.passwordPlaceholder')" /></el-form-item>
            <el-form-item :label="t('profile.confirmPassword')"><el-input v-model="confirmPassword" type="password" show-password autocomplete="new-password" /></el-form-item>
            <p v-if="passwordError" class="form-error" role="alert">{{ passwordError }}</p>
            <el-button type="primary" native-type="submit" :loading="passwordBusy">{{ t('profile.passwordSave') }}</el-button>
          </el-form>
        </section>
        <section class="profile-card profile-feedback">
          <h2>{{ t('profile.feedbackTitle') }}</h2>
          <el-button @click="feedback.openPanel"><el-icon aria-hidden="true"><ChatLineRound /></el-icon>{{ t('feedback.open') }}</el-button>
        </section>
        <section class="profile-card profile-preferences">
          <h2>{{ t('profile.preferencesTitle') }}</h2>
          <div class="profile-preference-row"><span>{{ t('common.theme') }}</span><ThemeSwitcher /></div>
          <div class="profile-preference-row"><span>{{ t('common.language') }}</span><LanguageSwitcher /></div>
        </section>
      </div>
    </main></ContentZoom>
  </div>
</template>

<style scoped>
.profile-shortcuts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; margin-bottom: 20px; }
.profile-shortcut {
  display: flex;
  min-width: 0;
  min-height: 76px;
  align-items: center;
  gap: 14px;
  padding: 16px 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
  box-shadow: var(--soft-shadow);
  color: var(--ink);
  text-decoration: none;
  transition: transform .18s var(--ease-spring, ease), border-color .18s ease, box-shadow .18s ease;
}
.profile-shortcut:hover { border-color: color-mix(in srgb, var(--accent) 30%, var(--line)); box-shadow: var(--shadow); transform: translateY(-2px); }
.profile-shortcut:active { transform: scale(.985); }
.profile-shortcut:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.profile-shortcut-icon {
  display: grid;
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  place-items: center;
  border-radius: 14px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 22px;
}
.profile-shortcut-copy { display: grid; min-width: 0; flex: 1; gap: 3px; }
.profile-shortcut-copy strong { color: var(--ink); font-size: 16px; font-weight: 650; line-height: 1.3; }
.profile-shortcut-copy small { overflow: hidden; color: var(--muted); font-size: 12px; line-height: 1.45; text-overflow: ellipsis; white-space: nowrap; }
.profile-shortcut-badge {
  display: inline-grid;
  min-width: 20px;
  height: 20px;
  flex: 0 0 auto;
  place-items: center;
  padding: 0 6px;
  border-radius: 99px;
  background: var(--accent);
  color: var(--on-accent, #fff);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.profile-shortcut-arrow { flex: 0 0 auto; color: var(--muted); font-size: 16px; }
@media (max-width: 768px) {
  .profile-shortcuts { grid-template-columns: 1fr; gap: 12px; margin-bottom: 12px; }
  .profile-shortcut { min-height: 68px; padding: 14px 16px; }
  .profile-shortcut-icon { width: 40px; height: 40px; flex-basis: 40px; border-radius: 13px; font-size: 20px; }
}
@media (prefers-reduced-motion: reduce) {
  .profile-shortcut { transition: none; }
}
</style>

<style scoped>
.profile-preference-row { display: flex; min-height: 44px; align-items: center; justify-content: space-between; gap: 16px; border-top: 1px solid var(--line); color: var(--ink-soft); font-size: 13px; }
.profile-preference-row:first-of-type { border-top: 0; }
.profile-preference-row :deep(.theme-switcher) { margin-left: auto; }
.profile-preference-row :deep(.language-switcher) { flex: none; }
</style>
