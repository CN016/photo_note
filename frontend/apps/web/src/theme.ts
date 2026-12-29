import { readonly, shallowRef } from 'vue'

export type ColorTheme = 'light' | 'dark'
export const LIGHT_PALETTES = ['iris'] as const
export type LightPalette = typeof LIGHT_PALETTES[number]
const THEME_KEY = 'photo-nini.theme'
const LIGHT_PALETTE: LightPalette = 'iris'
const selectedTheme = shallowRef<ColorTheme>('light')

/** 桌面侧栏与手机顶栏可能同时挂载，所有切换入口共享状态，避免图标与当前主题不一致。 */
export function useColorTheme() { return readonly(selectedTheme) }

/** iris 淡紫背景是唯一浅色色盘，强调蓝由主题层统一为参考图二图标蓝 #5565DF（深色同色相提亮）；旧版色盘记录和未知值都回退到 iris。 */
export function normalizeLightPalette(value: string | null): LightPalette {
  return LIGHT_PALETTES.includes(value as LightPalette) ? value as LightPalette : 'iris'
}

/** 启动时恢复明暗模式；浅色统一使用 iris 淡紫背景与参考图二靛蓝强调，旧色盘记录不再生效。 */
export function initializeTheme(): ColorTheme {
  const saved = localStorage.getItem(THEME_KEY)
  const theme: ColorTheme = saved === 'dark' ? 'dark' : 'light'
  applyTheme(theme)
  return theme
}

/** 保存主题偏好并立即更新根节点，让所有页面共享同一配色状态。 */
export function toggleTheme(): ColorTheme {
  const next: ColorTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  applyTheme(next)
  localStorage.setItem(THEME_KEY, next)
  return next
}

/** 同步站点、组件库和浏览器顶栏；浅色固定为 iris 色盘，强调蓝等颜色全部由 CSS 令牌提供。 */
function applyTheme(theme: ColorTheme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.dataset.palette = LIGHT_PALETTE
  root.classList.toggle('dark', theme === 'dark')
  selectedTheme.value = theme
  const pageColor = getComputedStyle(root).getPropertyValue('--page').trim()
  const headerColor = getComputedStyle(root).getPropertyValue('--app-header-color').trim()
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', headerColor || pageColor)
}

/** 读取根节点当前主题，供共享控件初始化显示状态。 */
export function currentTheme(): ColorTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}
