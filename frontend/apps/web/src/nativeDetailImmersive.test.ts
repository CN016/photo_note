import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const editor = source('./views/EditorPage.vue')
const platform = source('./platform.ts')
const detailStyles = source('./inspiration-detail.css')
const adapter = source('../../../packages/platform-adapters/index.ts')
const activity = source('../../../apps/android/native/app/src/main/java/love/imcn016/photo/MainActivity.java')
const shell = source('../../../apps/android/native/app/src/main/java/love/imcn016/photo/NativeShellService.java')

describe('灵感图详情顶部图片填充', () => {
  it('r58：Android 只读详情由原生让出顶部安全区，Web 用原生高度继续避让顶部按钮', () => {
    // 原生仅在详情态移除顶部 inset，左右和底部仍避让系统栏，状态栏透明覆盖图片。
    expect(activity).toContain('rootContent.setPadding(systemBars.left, detailImmersive ? 0 : systemBars.top, systemBars.right, Math.max(systemBars.bottom, imeInsets.bottom));')
    expect(activity).toContain('window.setStatusBarColor(detailImmersive ? Color.TRANSPARENT : topColor);')
    expect(activity).toContain('public int setDetailImmersive(boolean enabled)')
    expect(shell).toContain('else if ("setDetailImmersive".equals(method)) setDetailImmersive(call);')
    expect(shell).toContain('else if ("getSafeAreaInsets".equals(method)) getSafeAreaInsets(call);')
  })

  it('r58：进入只读详情请求沉浸，切换编辑或离开详情时立即恢复', () => {
    expect(editor).toContain('watch([isExisting, isEditing], ([existing, editing]) => {')
    expect(editor).toContain('void syncNativeDetailLayout(existing && !editing)')
    expect(editor).toContain('watch(() => route.name, name => {')
    expect(editor).toContain("if (!['edit-inspiration', 'organization-edit-inspiration', 'platform-edit-inspiration'].includes(String(name))) {")
    expect(editor).toContain('void syncNativeDetailLayout(false)')
    expect(platform).toContain("if (!(error instanceof Error && error.message === 'unsupported_method')) nativeDetailSafeArea = undefined")
    expect(platform).toContain('void ensureNativeDetailSafeArea()')
  })

  it('r58：桥接与页面保留旧 APK 降级，并对原生安全区高度做有限非负校验', () => {
    expect(adapter).toContain('getSafeAreaInsets(): Promise<{ topInset: number }>')
    expect(adapter).toContain('setDetailImmersive(options: { enabled: boolean }): Promise<{ topInset: number }>')
    expect(platform).toContain('Math.min(200, Math.round(inset))')
    expect(platform).toContain("document.documentElement.style.setProperty('--native-detail-safe-top', `${top}px`)")
    expect(platform).toContain("document.documentElement.style.removeProperty('--native-detail-safe-top')")
    expect(platform).toContain('if (sequence !== detailLayoutSequence) return')
    expect(platform).toContain('!area.supported')
  })

  it('r58：详情头部与全屏关闭沿用浏览器安全区，Android 无原生值时补上状态栏高度', () => {
    expect(detailStyles).toContain('--detail-top-safe: max(12px, env(safe-area-inset-top), calc(var(--native-detail-safe-top, 0px) + 12px));')
    expect(editor).toContain('.image-detail-header { position: absolute; inset: var(--detail-top-safe, max(12px, env(safe-area-inset-top))) 12px auto; z-index: 4; margin: 0; pointer-events: none; }')
    expect(editor).toContain('.inspiration-zoom-close { position: absolute; z-index: 2; top: var(--detail-top-safe, max(12px, env(safe-area-inset-top)));')
  })
})
