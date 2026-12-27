// 限顶层业务页，快捷键只触发浏览器已有操作，不把网页输入转给外壳。
if (window === window.top && location.origin === 'https://photo.016imcn.love') {
  Object.defineProperty(window, '__LIGHTNOTE_PC__', { value: 1 })
  window.addEventListener('keydown', event => {
    if (event.altKey && event.key === 'Home') { event.preventDefault(); location.assign('/delivery') }
    if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); history.back() }
    if (event.key === 'F5') { event.preventDefault(); location.reload() }
  })
}

// 同步现有 Web 页的主题和语言。仅发送布尔值，不传本地存储、账号或页面内容。
if (window === window.top && location.origin === 'https://photo.016imcn.love') {
  window.addEventListener('DOMContentLoaded', () => {
    const html = document.documentElement
    const sync = () => {
      const dark = html.dataset.theme === 'dark'
      const english = html.lang.toLowerCase().startsWith('en')
      window.__TAURI_INTERNALS__?.invoke('set_appearance', { dark, english }).catch(() => {})
    }
    new MutationObserver(sync).observe(html, { attributes: true, attributeFilter: ['data-theme','lang'] })
    sync()
  }, { once: true })
}
