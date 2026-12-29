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
/** 移动端默认只展示头像身份栏，点“编辑资料”后再展开头像、昵称与保存操作；桌面端始终展示完整表单。 */
const accountEditing = ref(false)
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
      <div class="profile-content">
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
        <section class="profile-card profile-account" :class="{ 'is-open': accountEditing }" :aria-label="t('profile.eyebrow')">
          <!-- 参考紧凑账户页：头像、昵称与手机号组成身份栏；编辑表单按需展开，桌面端忽略该折叠状态。 -->
          <div class="profile-identity">
            <el-avatar :size="52" :src="pendingAvatar?.previewUrl || avatarUrl">{{ nickname.slice(0, 1) }}</el-avatar>
            <div class="profile-identity-copy">
              <strong>{{ nickname || auth.user?.nickname || t('common.notSet') }}</strong>
              <small>{{ auth.user?.phone || t('common.notSet') }}</small>
            </div>
            <el-button class="profile-edit-toggle" :aria-expanded="accountEditing" aria-controls="profile-account-panel" @click="accountEditing = !accountEditing">{{ accountEditing ? t('profile.doneEditing') : t('profile.editProfile') }}</el-button>
          </div>
          <div id="profile-account-panel" class="profile-account-panel">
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
          </div>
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
      </div>
    </main></ContentZoom>
  </div>
</template>

<style scoped>
.profile-identity { display: none; }
.profile-content { min-width: 0; }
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
  /* r55 移动端“我的”：身份栏、双列服务卡与紧凑设置项；整体字号、头像与内边距同步收小。 */
  .profile-content { display: flex; flex-direction: column; gap: 12px; }
  .profile-grid { display: contents; }
  .profile-grid > .profile-card:not(.profile-account) { order: 2; }
  .profile-card { padding: 14px; border-radius: 18px; }
  .profile-card h2 { margin: 0 0 12px; font-size: 14px; font-weight: 600; line-height: 1.3; }
  .profile-shortcuts {
    order: 1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0;
    margin-bottom: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--surface);
    box-shadow: var(--soft-shadow);
  }
  .profile-shortcut { position: relative; min-height: 72px; gap: 8px; padding: 11px 10px; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
  .profile-shortcut + .profile-shortcut { border-left: 1px solid var(--line); }
  .profile-shortcut:hover { border-color: transparent; background: var(--surface-soft); box-shadow: none; transform: none; }
  .profile-shortcut-icon { width: 34px; height: 34px; flex-basis: 34px; border-radius: 11px; font-size: 18px; }
  .profile-shortcut-copy { gap: 2px; }
  .profile-shortcut-copy strong { font-size: 13.5px; }
  .profile-shortcut-copy small { display: -webkit-box; overflow: hidden; font-size: 10.5px; line-height: 1.35; white-space: normal; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
  .profile-shortcut-arrow { display: none; }
  .profile-shortcut-badge { position: absolute; top: 8px; right: 8px; min-width: 18px; height: 18px; padding: 0 5px; font-size: 10px; }

  .profile-account { order: 0; padding: 0; overflow: hidden; }
  .profile-identity { display: flex; min-width: 0; min-height: 76px; align-items: center; gap: 11px; padding: 12px 14px; }
  .profile-identity :deep(.el-avatar) { flex: 0 0 auto; background: var(--muted); color: #fff; font-size: 19px; }
  .profile-identity-copy { display: grid; min-width: 0; flex: 1; gap: 2px; }
  .profile-identity-copy strong { overflow: hidden; color: var(--ink); font-size: 16px; font-weight: 600; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
  .profile-identity-copy small { overflow: hidden; color: var(--muted); font-size: 11.5px; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }
  .profile-edit-toggle { min-height: 34px; flex: 0 0 auto; padding: 0 12px; border-color: var(--line); border-radius: 999px; background: transparent; color: var(--ink-soft); font-size: 12px; }
  .profile-edit-toggle:hover { border-color: var(--accent); color: var(--accent); }
  .profile-account-panel { display: none; padding: 0 14px 14px; border-top: 1px solid var(--line); }
  .profile-account.is-open .profile-account-panel { display: block; }
  .profile-account-panel > h2 { display: none; }
  .profile-account-panel .profile-avatar-row { align-items: center; gap: 12px; margin: 12px 0; }
  .profile-avatar-row :deep(.el-avatar) { --el-avatar-size: 56px !important; flex: 0 0 auto; font-size: 20px; }
  .profile-avatar-row > div { gap: 6px; }
  .profile-avatar-row .field-label { font-size: 11.5px; }
  .profile-avatar-row :deep(.el-button) { min-height: 32px; padding: 0 11px; font-size: 12px; }
  .profile-card :deep(.el-form-item) { margin-bottom: 12px; }
  .profile-card :deep(.el-form-item__label) { margin-bottom: 4px; font-size: 12px; line-height: 1.4; }
  .profile-card :deep(.el-input__wrapper) { min-height: 38px; padding: 0 10px; }
  .profile-card :deep(.el-input__inner) { font-size: 13.5px; }
  .profile-card :deep(.el-form .el-button) { min-height: 36px; padding: 0 14px; font-size: 12.5px; }
  .profile-feedback { min-height: 56px; flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; }
  .profile-feedback h2 { margin: 0; }
  .profile-feedback :deep(.el-button) { min-height: 34px; padding: 0 12px; font-size: 12px; }
  .profile-preferences { padding-bottom: 8px; }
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
@media (max-width: 768px) {
  .profile-preference-row { min-height: 40px; gap: 12px; font-size: 12.5px; }
}
</style>
