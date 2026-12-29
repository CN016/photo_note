import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  GALLERY_KEYBOARD_ACTIVE_CLASS,
  GALLERY_KEYBOARD_BOTTOM_VAR,
  galleryKeyboardInset,
  galleryKeyboardOpen,
} from './galleryKeyboard'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('图库搜索与加号的自适应输入法定位', () => {
  it('按 layout viewport 与 visualViewport 的差值计算输入法遮挡高度，并处理 offsetTop', () => {
    expect(galleryKeyboardInset(932, { height: 560, offsetTop: 0 })).toBe(372)
    expect(galleryKeyboardInset(932, { height: 560, offsetTop: 40 })).toBe(332)
    expect(galleryKeyboardInset(560, { height: 560, offsetTop: 0 })).toBe(0)
    expect(galleryKeyboardInset(932, null)).toBe(0)
    expect(galleryKeyboardInset(932, { height: Number.NaN, offsetTop: 0 })).toBe(0)
  })

  it('同时识别可视视口单独收缩和 Android 壳整体缩小布局视口两种输入法形态', () => {
    expect(galleryKeyboardOpen(932, 372, 932, true)).toBe(true)
    // 壳把布局视口缩小到 560、visualViewport 与 innerHeight 同步时，inset=0 仍要进入键盘态。
    expect(galleryKeyboardOpen(560, 0, 932, true)).toBe(true)
    expect(galleryKeyboardOpen(932, 0, 932, false)).toBe(false)
    expect(galleryKeyboardOpen(932, 0, 932, true)).toBe(false)
    expect(galleryKeyboardOpen(880, 0, 932, true)).toBe(false)
  })

  it('GalleryPage 以 rAF 合并视口事件、写入键盘态与像素变量，聚焦/失焦和卸载均可清理', () => {
    const page = source('./views/GalleryPage.vue')
    expect(page).toContain("import { GALLERY_KEYBOARD_ACTIVE_CLASS, GALLERY_KEYBOARD_BOTTOM_VAR, galleryKeyboardInset, galleryKeyboardOpen } from '../galleryKeyboard'")
    expect(page).toContain('function updateGalleryKeyboardViewport(): void')
    expect(page).toContain('galleryKeyboardFrame = requestAnimationFrame(() => {')
    expect(page).toContain('const inset = galleryKeyboardInset(innerHeight, window.visualViewport)')
    expect(page).toContain('const keyboardOpen = galleryKeyboardOpen(innerHeight, inset, galleryKeyboardBaseline, searchInputFocused)')
    expect(page).toContain('document.documentElement.classList.toggle(GALLERY_KEYBOARD_ACTIVE_CLASS, keyboardOpen)')
    expect(page).toContain('document.documentElement.style.setProperty(GALLERY_KEYBOARD_BOTTOM_VAR, `${keyboardOpen ? inset : 0}px`)')
    expect(page).toContain("window.addEventListener('resize', updateGalleryKeyboardViewport, { passive: true })")
    expect(page).toContain("window.visualViewport?.addEventListener('resize', updateGalleryKeyboardViewport)")
    expect(page).toContain("window.visualViewport?.addEventListener('scroll', updateGalleryKeyboardViewport)")
    expect(page).toContain("window.removeEventListener('resize', updateGalleryKeyboardViewport)")
    expect(page).toContain("window.visualViewport?.removeEventListener('resize', updateGalleryKeyboardViewport)")
    expect(page).toContain("window.visualViewport?.removeEventListener('scroll', updateGalleryKeyboardViewport)")
    const focus = page.slice(page.indexOf('function handleSearchFocus(): void {'), page.indexOf('function handleSearchBlur(): void {'))
    expect(focus).toContain('searchInputFocused = true')
    expect(focus).toContain('updateGalleryKeyboardViewport()')
    const blur = page.slice(page.indexOf('function handleSearchBlur(): void {'), page.indexOf('/** 输入法弹出或收起会触发视口尺寸变化'))
    expect(blur).toContain('searchInputFocused = false')
    expect(blur).toContain('updateGalleryKeyboardViewport()')
    expect(page).toContain('function clearGalleryKeyboard(): void')
    expect(page).toContain('document.documentElement.classList.remove(GALLERY_KEYBOARD_ACTIVE_CLASS)')
    expect(page).toContain('clearGalleryKeyboard(); document.documentElement.style.removeProperty(GALLERY_KEYBOARD_BOTTOM_VAR)')
    expect(page).toContain('clearGalleryKeyboard(); if (!managementBusy.value) exitManagement()')
    expect(GALLERY_KEYBOARD_ACTIVE_CLASS).toBe('gallery-keyboard-active')
    expect(GALLERY_KEYBOARD_BOTTOM_VAR).toBe('--gallery-keyboard-bottom')
  })

  it('键盘态隐藏底部导航，搜索框距键盘 18px、加号距键盘 10px，二者中心都落在键盘上方 36px', () => {
    const css = source('./refined-ui.css')
    expect(css).toContain('html.gallery-keyboard-active .mobile-navigation-bar {')
    expect(css).toContain('display: none !important;')
    expect(css).toContain('html.gallery-keyboard-active .gallery-floating-search.gallery-condition-body {')
    expect(css).toContain('bottom: calc(var(--gallery-keyboard-bottom, 0px) + 18px) !important;')
    expect(css).toContain('html.gallery-keyboard-active .create-fab.gallery-create-fab {')
    expect(css).toContain('bottom: calc(var(--gallery-keyboard-bottom, 0px) + 10px) !important;')
    // 输入框高 36px、加号高 52px：18 + 36/2 = 10 + 52/2 = 36。
    expect(18 + 36 / 2).toBe(10 + 52 / 2)
  })
})
