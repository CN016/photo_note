import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const themeStyles = source('./swiftui-theme.css')
const theme = source('./theme.ts')
const platform = source('./platform.ts')
const adapter = source('../../../packages/platform-adapters/index.ts')
const activity = source('../../../apps/android/native/app/src/main/java/love/imcn016/photo/MainActivity.java')
const shell = source('../../../apps/android/native/app/src/main/java/love/imcn016/photo/NativeShellService.java')

describe('r62 状态栏纯色跟随头部', () => {
  it('浅色和深色头部主色都由主题令牌提供，浏览器主题条也读取同一颜色', () => {
    expect(themeStyles).toContain('--app-header-color: #ffffff;')
    expect(themeStyles).toContain('--app-header-color: #000000;')
    expect(theme).toContain("getPropertyValue('--app-header-color')")
    expect(theme).toContain('headerColor || pageColor')
  })

  it('Web 只在色值为 #rrggbb 时传状态栏色；换主题或改色盘都会重新同步', () => {
    expect(adapter).toContain('setTheme(options: { dark: boolean; statusBarColor?: string }): Promise<void>')
    expect(platform).toContain("getComputedStyle(document.documentElement).getPropertyValue('--app-header-color')")
    expect(platform).toContain("/^#[0-9a-f]{6}$/i.test(color) ? color : undefined")
    expect(platform).toContain('statusBarColor ? { dark, statusBarColor } : { dark }')
    expect(platform).toContain("attributeFilter: ['data-theme', 'data-palette']")
  })

  it('原生校验 Web 色值，状态栏与补给视图同步色值，并按亮度切换系统图标明暗', () => {
    expect(activity).toContain('void applyWebTheme(boolean dark, String statusBarColor)')
    expect(activity).toContain('private static Integer parseHeaderColor(String value)')
    expect(activity).toContain('if (!color.matches("#[0-9a-fA-F]{6}")) return null;')
    expect(activity).toContain('window.setStatusBarColor(detailImmersive ? Color.TRANSPARENT : topColor);')
    expect(activity).toContain('controller.setAppearanceLightStatusBars(ColorUtils.calculateLuminance(topColor) >= 0.5);')
    expect(activity).toContain('private void installTopChrome()')
    expect(activity).toContain('private void applyTopChrome()')
    expect(activity).toContain('topChrome.setBackgroundColor(headerColor());')
    expect(shell).toContain('String statusBarColor = call.getString("statusBarColor");')
    expect(shell).toContain('activity.applyWebTheme(dark, statusBarColor);')
  })
})
