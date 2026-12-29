import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(source(path)) as Record<string, unknown>

/** 递归展开命名空间，锁定中英文键集合一致并逐个检查值非空。 */
function leafEntries(value: Record<string, unknown>, prefix = ''): Array<[string, unknown]> {
  return Object.entries(value).flatMap(([key, child]) => child && typeof child === 'object' && !Array.isArray(child)
    ? leafEntries(child as Record<string, unknown>, `${prefix}${key}.`)
    : [[`${prefix}${key}`, child] as [string, unknown]])
}
const leafKeys = (value: Record<string, unknown>) => leafEntries(value).map(([key]) => key)

/** 去掉注释后检查代码里没有硬编码中文或伪造的交付事件。 */
function withoutComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const page = source('./ProfilePage.vue')
const zh = json('../i18n/profile.zh-CN.json')
const en = json('../i18n/profile.en-US.json')

const PROFILE_KEYS = [
  'feedbackTitle', 'preferencesTitle', 'eyebrow', 'title', 'editProfile', 'doneEditing', 'subtitle', 'shortcutsLabel',
  'ledgerShortcut', 'ledgerShortcutDescription', 'planningMessagesShortcut', 'planningMessagesShortcutDescription',
  'planningMessagesUnread', 'avatar', 'avatarChange', 'avatarHelp', 'nickname', 'nicknamePlaceholder', 'saveProfile',
  'profileSaved', 'passwordTitle', 'currentPassword', 'newPassword', 'confirmPassword', 'passwordPlaceholder',
  'passwordMismatch', 'passwordChanged', 'passwordSave', 'profileError', 'passwordError',
]
const NEW_SHORTCUT_KEYS = [
  'shortcutsLabel', 'ledgerShortcut', 'ledgerShortcutDescription',
  'planningMessagesShortcut', 'planningMessagesShortcutDescription', 'planningMessagesUnread',
]

/** 锁定 r44 “我的”页：快捷入口、未读角标与原有四张资料卡片并存，标题统一为“我的”/“Profile”。 */
describe('“我的”页面', () => {
  it('h1 使用 profile.title，首屏两个快捷入口依次指向 /ledger 与 /planning-messages', () => {
    expect(page).toContain('<h1>{{ t(\'profile.title\') }}</h1>')
    expect(page).not.toContain('<h1>{{ t(\'profile.eyebrow\') }}</h1>')
    expect(page).toContain('<nav class="profile-shortcuts" :aria-label="t(\'profile.shortcutsLabel\')">')
    const ledgerLink = '<RouterLink class="profile-shortcut" to="/ledger">'
    const planningLink = '<RouterLink class="profile-shortcut" to="/planning-messages">'
    expect(page).toContain(ledgerLink)
    expect(page).toContain(planningLink)
    expect(page.indexOf(ledgerLink)).toBeLessThan(page.indexOf(planningLink))
    // 快捷入口直接进入收支与策划总结消息视图，不跳转到完整的消息中心。
    expect(page).not.toContain('class="profile-shortcut" to="/messages"')
    for (const key of ['ledgerShortcut', 'ledgerShortcutDescription', 'planningMessagesShortcut', 'planningMessagesShortcutDescription']) {
      expect(page, key).toContain(`t('profile.${key}')`)
    }
    expect(page).toContain('.profile-shortcuts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));')
  })

  it('保留原有四张 profile-card 资料卡片及其操作入口', () => {
    expect(page.match(/<section class="profile-card[^"]*"[^>]*>/g)).toHaveLength(4)
    for (const key of ['eyebrow', 'passwordTitle', 'feedbackTitle', 'preferencesTitle']) {
      expect(page, key).toContain(`<h2>{{ t('profile.${key}') }}</h2>`)
    }
    // 资料、密码、反馈与界面偏好四张卡片的操作入口仍在。
    expect(page).toContain('<el-button type="primary" native-type="submit" :loading="profileBusy">{{ t(\'profile.saveProfile\') }}</el-button>')
    expect(page).toContain('<el-button type="primary" native-type="submit" :loading="passwordBusy">{{ t(\'profile.passwordSave\') }}</el-button>')
    expect(page).toContain('@click="feedback.openPanel"')
    expect(page).toContain('{{ t(\'common.theme\') }}')
    expect(page).toContain('{{ t(\'common.language\') }}')
  })

  it('r55：移动端使用身份栏、双列服务卡与按需展开的账户编辑面板', () => {
    expect(page).toContain('const accountEditing = ref(false)')
    expect(page).toContain('<section class="profile-card profile-account" :class="{ \'is-open\': accountEditing }" :aria-label="t(\'profile.eyebrow\')">')
    expect(page).toContain('<div class="profile-identity">')
    expect(page).toContain('<strong>{{ nickname || auth.user?.nickname || t(\'common.notSet\') }}</strong>')
    expect(page).toContain('<small>{{ auth.user?.phone || t(\'common.notSet\') }}</small>')
    expect(page).toContain(':aria-expanded="accountEditing" aria-controls="profile-account-panel" @click="accountEditing = !accountEditing"')
    expect(page).toContain('{{ accountEditing ? t(\'profile.doneEditing\') : t(\'profile.editProfile\') }}')
    expect(page).toContain('<div id="profile-account-panel" class="profile-account-panel">')
    // 移动端双列服务卡共享一张表面，账户编辑表单默认收起，桌面端仍由基础样式完整展示。
    expect(page).toContain('.profile-identity { display: none; }')
    expect(page).toContain('<div class="profile-content">')
    expect(page).toMatch(/\.profile-shortcuts \{\r?\n\s+order: 1;\r?\n\s+grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\r?\n\s+gap: 0;/)
    expect(page).toContain('.profile-content { display: flex; flex-direction: column; gap: 12px; }')
    expect(page).toContain('.profile-grid { display: contents; }')
    expect(page).toContain('.profile-grid > .profile-card:not(.profile-account) { order: 2; }')
    expect(page).toContain('.profile-account { order: 0; padding: 0; overflow: hidden; }')
    expect(page).toContain('order: 1;')
    expect(page).toContain('.profile-shortcut-icon { width: 34px; height: 34px; flex-basis: 34px; border-radius: 11px; font-size: 18px; }')
    expect(page).toContain('.profile-account-panel { display: none; padding: 0 14px 14px; border-top: 1px solid var(--line); }')
    expect(page).toContain('.profile-account.is-open .profile-account-panel { display: block; }')
    expect(page).toContain('.profile-feedback { min-height: 56px; flex-direction: row;')
  })

  it('未读角标只统计 delivery 消息，0 不显示、超过 99 显示 99+，并带无障碍未读标签', async () => {
    expect(page).toContain("import { loadPlanningMessages } from '../planningMessages'")
    expect(page).toContain('const planningUnread = ref(0)')
    expect(page).toContain('onMounted(() => { void refreshPlanningUnread() })')
    expect(page).toContain('const { items } = await loadPlanningMessages()')
    expect(page).toContain('planningUnread.value = items.filter(item => !item.read_at).length')
    // 读取失败时回退为 0，不影响资料、密码等其余功能。
    expect(page).toMatch(/catch \{\s+planningUnread\.value = 0\s+\}/)
    expect(page).toContain('<span v-if="planningUnread" class="profile-shortcut-badge" :aria-label="t(\'profile.planningMessagesUnread\', { count: planningUnread })">{{ planningUnread > 99 ? \'99+\' : planningUnread }}</span>')
    expect(page).toContain('.profile-shortcut-badge {')
    // 角标只由现有交付事件通知派生，不伪造尾款/加片事件。
    const code = withoutComments(page)
    expect(code).not.toContain('尾款')
    expect(code).not.toContain('加片')
    expect(code).not.toMatch(/final_payment|add_photos|finalPayment|addPhotos|balance_payment|extra_photos/)
    expect(code).not.toContain('event_type')
  })

  it('profile 中英文键集合一致、值非空；新快捷入口键齐全且标题为“我的”/“Profile”', () => {
    expect(leafKeys(en).sort()).toEqual(leafKeys(zh).sort())
    for (const [key, value] of [...leafEntries(zh), ...leafEntries(en)]) {
      expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true)
    }
    for (const key of PROFILE_KEYS) {
      expect(zh, `zh ${key}`).toHaveProperty(key)
      expect(en, `en ${key}`).toHaveProperty(key)
    }
    for (const key of NEW_SHORTCUT_KEYS) {
      expect(typeof zh[key] === 'string' && String(zh[key]).trim().length > 0, `zh ${key}`).toBe(true)
      expect(typeof en[key] === 'string' && String(en[key]).trim().length > 0, `en ${key}`).toBe(true)
    }
    // r44：标题统一为“我的”/“Profile”，账户资料卡片标题改为“账户资料”/“Account details”。
    expect(zh.title).toBe('我的')
    expect(en.title).toBe('Profile')
    expect(zh.editProfile).toBe('编辑资料')
    expect(en.editProfile).toBe('Edit profile')
    expect(zh.eyebrow).toBe('账户资料')
    expect(en.eyebrow).toBe('Account details')
    expect(zh.ledgerShortcut).toBe('收支')
    expect(zh.planningMessagesShortcut).toBe('策划总结消息')
    expect(String(zh.planningMessagesUnread)).toContain('{count}')
    expect(String(en.planningMessagesUnread)).toContain('{count}')

    const index = source('../i18n/index.ts')
    expect(index).toContain("import profileZh from './profile.zh-CN.json'")
    expect(index).toContain("import profileEn from './profile.en-US.json'")
    expect(index).toContain('profile: profileZh')
    expect(index).toContain('profile: profileEn')
  })
})
