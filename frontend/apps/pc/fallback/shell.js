// 登录与断网页共用桌面侧的两个外观偏好，保存前只接收布尔值。
const offline = document.body.classList.contains('offline')
const home = 'https://photo.016imcn.love/delivery'
const action = name => window.__TAURI_INTERNALS__.invoke('window_action', { action:name })
const en = { back:'Back', reload:'Refresh', delivery:'Delivery', minimize:'Minimize', maximize:'Maximize', restore:'Restore', close:'Close', title:'Unable to connect', details:'Check your internet connection and try again.', retry:'Reconnect' }
const zh = { back:'返回', reload:'刷新', delivery:'交付', minimize:'最小化', maximize:'最大化', restore:'还原', close:'关闭', title:'暂时无法连接', details:'请检查网络连接，稍后再试。', retry:'重新连接' }
let labels = zh
const maximize = document.querySelector('[data-action=maximize]')
const update = (button, label) => {
  button.title = label
  button.setAttribute('aria-label', label)
}
const sync = async () => {
  const key = await action('state') ? 'restore' : 'maximize'
  maximize.querySelector('i').className = key
  update(maximize, labels[key])
}
window.setAppearance = (dark, english) => {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.documentElement.lang = english ? 'en-US' : 'zh-CN'
  labels = english ? en : zh
  localStorage.setItem('desktop.dark', String(dark))
  localStorage.setItem('desktop.english', String(english))
  document.querySelector('#label').textContent = offline ? labels.retry : labels.delivery
  if (offline) {
    for (const name of ['title','details']) document.getElementById(name).textContent = labels[name]
  } else {
    for (const button of document.querySelectorAll('button')) update(button, labels[button.dataset.action])
    void sync().catch(() => {})
  }
}
const pref = (key, initial) => localStorage.getItem(key) === null ? initial : localStorage.getItem(key) === 'true'
window.setAppearance(pref('desktop.dark', matchMedia('(prefers-color-scheme: dark)').matches), pref('desktop.english', navigator.language.toLowerCase().startsWith('en')))
if (!offline) {
  // 控件只发送固定枚举，宿主再次检查子视图与页面来源。
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', () => action(button.dataset.action))
  }
  window.addEventListener('resize', () => { void sync().catch(() => {}) })
  // 拖动在移动超过阈值后交给系统，保留单击和双击的原生判定。
  let anchor
  window.addEventListener('mousedown', event => {
    if (event.button === 0 && !event.target.closest('button')) {
      anchor = { x:event.clientX, y:event.clientY }
    }
  })
  window.addEventListener('mousemove', event => {
    if (!anchor || !(event.buttons & 1)) return
    if (Math.hypot(event.clientX-anchor.x, event.clientY-anchor.y) >= 3) {
      anchor = undefined
      void action('drag')
    }
  })
  window.addEventListener('mouseup', () => { anchor = undefined })
  window.addEventListener('dblclick', event => {
    if (!event.target.closest('button')) void action('maximize')
  })
  window.addEventListener('contextmenu', event => event.preventDefault())
}
window.addEventListener('keydown', event => {
  const key = event.altKey && event.key === 'ArrowLeft' ? 'back'
    : event.key === 'F5' ? 'reload' : event.altKey && event.key === 'Home' ? 'delivery' : ''
  if (!key) return
  event.preventDefault()
  if (offline) key === 'back' ? history.back() : location.assign(home)
  else void action(key)
})
